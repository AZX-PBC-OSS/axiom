import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  artifactBehaviour,
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledSchema,
  EvaluationReport,
  LookupProvenance,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';

/** The resolved half of a lookup record; a stale one states only why it could not resolve. */
function resolved(
  lookup: LookupProvenance | undefined,
): Extract<LookupProvenance, { readonly key: readonly unknown[] }> {
  if (lookup === undefined || !('key' in lookup)) {
    throw new Error('the report states no resolved lookup');
  }
  return lookup;
}

/**
 * Audit and provenance.
 *
 * A stored decision is auditable only if the report states what it resolved against: which table,
 * which version, which row, at which record date, and whether the answer was a hit. That record is
 * what a reviewer reproduces years later without re-deciding anything — and what makes a
 * republished table, or a table version the artifact did not pin, visible instead of silent.
 */

const TABLE: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['alpha', 'beta'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

/** The same version number with different content: a republished document, which no digest can hide. */
const REPUBLISHED: LookupTableDocument = { ...TABLE, values: ['alpha'] };
const NEXT_VERSION: LookupTableDocument = { ...TABLE, tableVersion: 2 };

const DOCUMENT = {
  schemaId: 's_audit',
  schemaVersion: 1,
  exprVersion: 1,
  datasets: [{ tableId: 't_codes', tableVersion: 1 }],
  fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_code',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_code',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.code',
      expr: 'in_set(t_codes, f_code)',
    },
  ],
  messages: { 'validate.code': { en: 'The code is not in the set.' } },
};

function declarationOf(
  tables: readonly LookupTableDocument[],
): readonly CompiledDatasetDeclaration[] {
  return tables.map((table) => {
    const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.dataset.declaration;
  });
}

function compiled(): CompiledSchema {
  const result = compile(JSON.stringify(DOCUMENT), { datasets: declarationOf([TABLE]) });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

function judged(
  tables: readonly LookupTableDocument[],
  code: string,
  recordDate: string,
): EvaluationReport {
  return evaluate(
    compiled(),
    { values: { f_code: code } },
    { lookup: new MemoryLookupStore(tables), recordDate },
  );
}

describe('a report states what it resolved against', () => {
  it('names the table, version, digest, key, record date and hit', () => {
    const report = judged([TABLE], 'alpha', '2026-03-01');
    expect(report.lookups).toEqual([
      {
        tableId: 't_codes',
        tableVersion: 1,
        tableSha256: canonicalHash(TABLE),
        asOfDate: '2026-03-01',
        key: ['alpha'],
        hit: true,
        matchedRowId: null,
      },
    ]);
    expect(report.status).toBe('PASS');
  });

  it('records a miss as provenance too, so an audit sees the question that was asked', () => {
    const report = judged([TABLE], 'zed', '2026-03-01');
    const [lookup] = report.lookups ?? [];
    expect(resolved(lookup).hit).toBe(false);
    expect(resolved(lookup).key).toEqual(['zed']);
    expect(report.status).toBe('FAIL');
  });

  it('replays the resolution from the canonical text a host archived', () => {
    const archived = judged([TABLE], 'alpha', '2026-03-01');
    // A host stores the canonical text, not the object, so the replay reads the archive back
    // through the same boundary a request body crosses. (`determinism-replay.test.ts` owns the
    // general "one input, one report" law; this case is about the provenance surviving it.)
    const stored = parseRestrictedJson(canonicalizeRestricted(archived)) as EvaluationReport;
    expect(stored.lookups).toEqual(archived.lookups);
    expect(stored.lookups?.[0]).toMatchObject({
      tableId: 't_codes',
      tableVersion: 1,
      asOfDate: '2026-03-01',
      hit: true,
    });
    expect(stored.reportHash).toBe(archived.reportHash);
  });

  it('refuses a republished pinned version before its digest can reach a report', () => {
    const original = judged([TABLE], 'beta', '2026-03-01');
    // The two documents really are different bytes at one version number.
    expect(canonicalHash(REPUBLISHED)).not.toBe(canonicalHash(TABLE));
    const originalLookup = resolved(original.lookups?.[0]);
    expect(originalLookup.tableVersion).toBe(1);
    expect(originalLookup.tableSha256).toBe(canonicalHash(TABLE));

    // The pin names the bytes, not only the version, so a republished table is refused at
    // pairing — before a report exists to hash. There is no self-consistent report over bytes
    // that were never pinned, which is stronger than the older "the hash changes" contract:
    // there is no hash at all. The refusal names the table, the version and both digests, the
    // same vocabulary `admitOfflineArtifact`'s `table_digest_mismatch` uses.
    expect(() => judged([REPUBLISHED], 'beta', '2026-03-01')).toThrow(AxiomError);
    expect(() => judged([REPUBLISHED], 'beta', '2026-03-01')).toThrow(
      `table t_codes version 1 canonical digest mismatch: expected ${canonicalHash(TABLE)}, actual ${canonicalHash(REPUBLISHED)}`,
    );
  });

  it('refuses a version the artifact did not pin instead of reading a neighbour', () => {
    const report = judged([NEXT_VERSION], 'alpha', '2026-03-01');
    // No result from a version this record does not belong to: the report states STALE_DATA
    // and the provenance names the reason rather than a row from v2.
    expect(report.status).toBe('UNKNOWN');
    expect(report.diagnostics?.map((diagnostic) => diagnostic.code)).toContain('STALE_DATA');
    expect(report.lookups).toEqual([{ tableId: 't_codes', reason: 'version_mismatch' }]);
  });

  it('refuses a record date the held version does not cover', () => {
    const report = judged([TABLE], 'alpha', '2027-03-01');
    expect(report.status).toBe('UNKNOWN');
    expect(report.lookups).toEqual([{ tableId: 't_codes', reason: 'out_of_range' }]);
  });

  it('names the decision the report took by the artifact’s behaviour hash', () => {
    const artifact = compiled();
    const report = judged([TABLE], 'alpha', '2026-03-01');
    const behaviour = artifactBehaviour(artifact);

    expect(report.schemaId).toBe('s_audit');
    expect(report.schemaVersion).toBe(1);
    expect(report.behaviorHash).toBe(behaviour.behaviorHash);
    expect(report.rules?.[0]?.ruleHash).toBe(
      behaviour.rules.find((rule) => rule.ruleId === 'r_code')?.ruleHash,
    );
    // The bytes are pinned beside the decision: this is the digest a device admits and a host
    // archives, and it is what `admitOfflineArtifact` compares before any evaluation.
    expect(canonicalHash(artifact)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps wording out of the decision pin and a rule change inside it', () => {
    const declared = artifactBehaviour(compiled()).behaviorHash;

    const reworded = compile(
      JSON.stringify({
        ...DOCUMENT,
        messages: { 'validate.code': { en: 'A differently worded refusal.' } },
      }),
      { datasets: declarationOf([TABLE]) },
    );
    if (!reworded.ok) throw new Error(JSON.stringify(reworded.diagnostics));
    // Presentation is not a decision: rewording a message must not claim a different behaviour,
    // or every translation would look like a rule change in the archive.
    expect(artifactBehaviour(reworded.schema).behaviorHash).toBe(declared);

    const changed = compile(
      JSON.stringify({
        ...DOCUMENT,
        rules: [{ ...DOCUMENT.rules[0], severity: 'warn' }],
      }),
      { datasets: declarationOf([TABLE]) },
    );
    if (!changed.ok) throw new Error(JSON.stringify(changed.diagnostics));
    expect(artifactBehaviour(changed.schema).behaviorHash).not.toBe(declared);
  });

  it('admits an offline artifact only with the table version it pins', () => {
    const artifact = compiled();
    const pinned = canonicalHash(artifact);

    expect(
      admitOfflineArtifact({
        artifact,
        expectedSha256: pinned,
        tables: [TABLE],
        recordDate: '2026-03-01',
      }).kind,
    ).toBe('admitted');

    const refused = admitOfflineArtifact({
      artifact,
      expectedSha256: pinned,
      tables: [NEXT_VERSION],
      recordDate: '2026-03-01',
    });
    expect(refused.kind === 'refused' ? refused.reason : undefined).toBe('table_missing');
  });
});
