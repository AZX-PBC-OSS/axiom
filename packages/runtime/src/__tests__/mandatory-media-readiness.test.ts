import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  evaluate,
  evaluateReadiness,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * A declared array minimum is an artifact-decidable fact, not a rule.
 *
 * `report.status` is the rules fold and stays `PASS`. The admission answer is
 * `evaluateReadiness()` (and `submissionVerdict()`, and `evaluateSubmission().readiness`); a host
 * that read `PASS` as "ready" would ship a form with no photo.
 */

const DOCUMENT = {
  schemaId: 's_mandatory_media',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_photos',
      primitive: 'array',
      control: 'tags',
      items: { primitive: 'media_ref' },
      rowKey: { mode: 'assigned' },
      minItems: 1,
    },
  ],
};

const PHOTO = {
  id: 'p_1',
  sha256: '1'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 2048,
  tags: [],
  status: 'CAPTURED',
};

function compiled(): CompiledSchema {
  const result = compile(JSON.stringify(DOCUMENT));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'));
  }
  return result.schema;
}

describe('a mandatory photo', () => {
  it('keeps the rules status PASS and answers readiness BLOCKED from its own door', () => {
    const report = evaluate(compiled(), { values: { f_photos: [] } });
    expect(report.status).toBe('PASS');
    const readiness = evaluateReadiness(compiled(), { values: { f_photos: [] } });
    expect(readiness.verdict).toBe('BLOCKED');
    expect(readiness.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_photos', bound: 'minItems', count: 0, limit: 1 },
    ]);
  });

  it('states the same facts at every door that answers readiness', () => {
    const input = { values: { f_photos: [] } };
    const readiness = evaluateReadiness(compiled(), input);
    const verdict = submissionVerdict(compiled(), input);
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    const boundary = evaluateSubmission(compiled(), input);
    if (boundary.outcome === 'refused') throw new Error(JSON.stringify(boundary.refusal));

    expect(readiness.verdict).toBe(verdict.form.verdict);
    expect(readiness.blockers).toEqual(verdict.form.blockers);
    expect(readiness.undeterminedChecks).toEqual(verdict.form.undeterminedChecks);
    expect(readiness.hasDeferredChecks).toBe(verdict.form.hasDeferredChecks);
    expect(boundary.readiness).toEqual(readiness);
    expect(boundary.report.status).toBe('PASS');
  });

  it('carries readiness as a real field of the submission envelope, not of the report', () => {
    const outcome = evaluateSubmission(compiled(), { values: { f_photos: [] } });
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
    expect(outcome.readiness.verdict).toBe('BLOCKED');
    expect(outcome.readiness.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_photos', bound: 'minItems', count: 0, limit: 1 },
    ]);
    expect(Object.hasOwn(outcome, 'readiness')).toBe(true);
    expect(Object.hasOwn(outcome.report, 'readiness')).toBe(false);
  });

  it('answers SUBMIT when the photo is present, so readiness is not a constant refusal', () => {
    const input = { values: { f_photos: [PHOTO] } };
    expect(evaluate(compiled(), input).status).toBe('PASS');
    expect(evaluateReadiness(compiled(), input).verdict).toBe('SUBMIT');
    expect(evaluateReadiness(compiled(), input).blockers).toEqual([]);
    expect(submissionVerdict(compiled(), input).outcome).toBe('SUBMIT');
  });

  it('has no readiness member in the canonical report bytes', () => {
    const report = evaluate(compiled(), { values: { f_photos: [] } });
    expect(Object.hasOwn(report, 'readiness')).toBe(false);
    expect(canonicalizeRestricted(report)).not.toContain('readiness');
    expect(report.reportHash).toBe(evaluate(compiled(), { values: { f_photos: [] } }).reportHash);
  });
});
