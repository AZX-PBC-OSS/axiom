/**
 * Attack 2 — the publish gate must be a verdict about executed evidence, never about bytes
 * that claim a verdict.
 *
 * Every case here tries to obtain `ready: true` without running the case that decides the
 * rule: a forged stored report, a replayed run, a missing case, a compile that only declares
 * evidence, a stub expression a client artifact carries, duplicate case ids, or a table the
 * artifact pins and the run does not hold.
 */
import { describe, expect, it } from 'vitest';
import {
  artifactBehaviour,
  createEngine,
  describeFormState,
  evaluate,
  evaluateSubmission,
  isRecord,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { PublishVerificationOptions } from '@azx-pbc/axiom-compiler';
import { diffAgainstPublished, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { compiled } from './support.js';

/** A one-rule document whose only rule is a server-tier `validate`. */
function validateDocument(
  expr: string,
  testCases?: readonly Record<string, unknown>[],
  kind = 'validate',
): Record<string, unknown> {
  return {
    schemaId: 'publish_contract',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_a', primitive: 'integer', control: 'integer' }],
    messages: { m: { en: 'bad' }, g: { en: 'blocked' }, gi: { en: 'item' } },
    rules: [
      {
        ruleId: 'r_contract',
        kind,
        scope: 'field',
        fieldId: 'f_a',
        severity: 'block',
        evaluateOn: 'server',
        messageKey: 'm',
        expr,
        ...(testCases === undefined ? {} : { testCases }),
      },
    ],
  };
}

/** One parsed scenario suite over one record. */
function suite(expectations: unknown, given: unknown = { values: { f_a: 1 } }) {
  const parsed = parseScenarioSuite(
    JSON.stringify({
      suiteVersion: 1,
      defaults: { tier: 'server' },
      scenarios: [{ scenarioId: 's_one', given, expect: expectations }],
    }),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

/** One scenario suite asserting a single rule observation. */
function ruleSuite(ruleId: string, outcome: 'PASS' | 'FAIL' | 'UNKNOWN' | 'DEFERRED') {
  return suite({ rules: [{ ruleId, outcome }] });
}

describe('a stored report is never publish evidence', () => {
  it('ignores a forged ready report passed beside the run', () => {
    const artifact = compiled(validateDocument('f_a < 1000000'));
    const forged = {
      ready: true,
      behaviorHash: artifactBehaviour(artifact).behaviorHash,
      datasetHashes: [],
      coverage: [
        { ruleId: 'r_contract', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      ],
      observedOnly: [],
      gaps: [],
    };
    const verdict = verifyPublishReadiness(
      artifact,
      forged as unknown as PublishVerificationOptions,
    );
    expect(verdict.ready).toBe(false);
    expect((verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind)).toContain('no_evidence');
  });

  it('derives the behaviour hash from the artifact it ran, not from a stored one', () => {
    const first = compiled(validateDocument('f_a < 0'));
    const second = compiled(validateDocument('f_a < 1000000'));
    // The suite happens to hold against the first artifact and not the second.
    const captured = ruleSuite('r_contract', 'FAIL');
    const verdict = verifyPublishReadiness(second, { suites: [captured] });
    expect(verdict.behaviorHash).toBe(artifactBehaviour(second).behaviorHash);
    expect(verdict.behaviorHash).not.toBe(artifactBehaviour(first).behaviorHash);
    expect(verdict.ready).toBe(false);
    expect((verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind)).toContain('failed_scenario');
  });
});

describe('a publish verdict needs each reachable branch executed', () => {
  it('does not publish a rule with only one of its two branches', () => {
    const artifact = compiled(validateDocument('f_a < 1000000'));
    const verdict = verifyPublishReadiness(artifact, {
      suites: [ruleSuite('r_contract', 'PASS')],
    });
    expect(verdict.ready).toBe(false);
    expect((verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind)).toContain('no_firing');
  });

  it('reports declared evidence without a readiness member at all', () => {
    const result = compile(JSON.stringify(validateDocument('f_a < 1000000')));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.hasOwn(result, 'ready')).toBe(false);
    expect(Object.hasOwn(result.declaredEvidence, 'ready')).toBe(false);
    expect(result.declaredEvidence.gaps.map((gap) => `${gap.kind}:${gap.path}`)).toEqual([
      'no_evidence:$.rules[0].testCases',
    ]);
  });

  it('does not let a duplicate case id hide a case that did not hold', () => {
    const artifact = compiled(
      validateDocument('f_a < 1000000', [
        { caseId: 'same_id', values: { f_a: 1 }, expected: 'PASS' },
        // The same id again, and a claim the run contradicts.
        { caseId: 'custom', values: { f_a: 2000000 }, expected: 'PASS' },
      ]),
    );
    // Rewrite both ids to one to model a forged artifact that reuses an identity.
    const reused: CompiledSchema = {
      ...artifact,
      rules: (artifact.rules ?? []).map((rule) => ({
        ...rule,
        ...(rule.testCases === undefined
          ? {}
          : {
              testCases: rule.testCases.map((testCase) =>
                isRecord(testCase) ? { ...testCase, caseId: 'same_id' } : testCase,
              ),
            }),
      })),
    };
    const verdict = verifyPublishReadiness(reused);
    expect(verdict.ready).toBe(false);
    // The id names a case for a human; it is not the case's identity. Both vectors ran, in
    // declaration order, so the failing claim could not be collapsed into the passing one that
    // shares its name.
    expect(verdict.vectors.map((vector) => vector.position)).toEqual([1, 2]);
    expect(verdict.coverage).toEqual([
      { ruleId: 'r_contract', kind: 'validate', attempts: 2, firing: false, nonFiring: true },
    ]);
    expect((verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind)).toContain('failed_vector');
  });

  it('publishes only after both branches ran and held', () => {
    const artifact = compiled(
      validateDocument('f_a < 1000000', [
        { caseId: 'passing', values: { f_a: 1 }, expected: 'PASS' },
        { caseId: 'firing', values: { f_a: 2000000 }, expected: 'FAIL' },
      ]),
    );
    const verdict = verifyPublishReadiness(artifact);
    expect(verdict.ready).toBe(true);
  });
});

describe('a client artifact cannot publish a server rule it never executed', () => {
  it('refuses to treat a client stub as the deciding case', () => {
    const text = JSON.stringify(validateDocument('f_a < 1000000'));
    const server = compile(text, { target: 'server' });
    const client = compile(text, { target: 'client' });
    expect(server.ok && client.ok).toBe(true);
    if (!server.ok || !client.ok) return;
    const run = ruleSuite('r_contract', 'PASS');

    // The server artifact needs the firing case its real expression can reach.
    const serverVerdict = verifyPublishReadiness(server.schema, { suites: [run] });
    expect(serverVerdict.ready).toBe(false);

    // The same document compiled for a device replaces the server expression with a boolean
    // `true` stub and strips its cases: no evidence can be executed against it, so the run is
    // refused before it starts rather than reading the stub's branch as the authored check's.
    const clientVerdict = verifyPublishReadiness(client.schema, { suites: [run] });
    expect(clientVerdict.ready).toBe(false);
    expect((clientVerdict.ready ? [] : clientVerdict.gaps).map((gap) => gap.kind)).toEqual([
      'client_artifact',
    ]);
    expect(clientVerdict.vectors).toEqual([]);
    expect(clientVerdict.suites).toEqual([]);
  });

  it('does not let a client-stubbed gate skip its undecided branch', () => {
    const document = {
      schemaId: 'publish_gate',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'integer', control: 'integer' }],
      messages: { g: { en: 'blocked' }, gi: { en: 'item' } },
      primaryGateId: 'r_gate',
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'server',
          severity: 'block',
          messageKey: 'g',
          expr: 'f_a < 1000000',
          gate: {
            hard: true,
            items: [{ itemId: 'i1', expr: 'f_a < 1000000', messageKey: 'gi' }],
          },
        },
      ],
    };
    const client = compile(JSON.stringify(document), { target: 'client' });
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    const verdict = verifyPublishReadiness(client.schema, {
      suites: [ruleSuite('r_gate', 'PASS')],
    });
    // A gate's firing branch is a decided failure, which a stub can never take — and the device
    // artifact is refused before the stub is read at all.
    expect(verdict.ready).toBe(false);
    expect((verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind)).toEqual(['client_artifact']);
  });

  it('refuses a target-stripped stub rather than reading it as the authored check', () => {
    // A carrier that drops the declared target must not get a pass: the rule is the stub exactly
    // (server-tier, literal `true`, no embedded case), so its observation proves no branch.
    const text = JSON.stringify(validateDocument('f_a < 1000000'));
    const client = compile(text, { target: 'client' });
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    const { target: _stripped, ...stubArtifact } = client.schema;
    const verdict = verifyPublishReadiness(stubArtifact, {
      suites: [ruleSuite('r_contract', 'PASS')],
    });
    expect(verdict.ready).toBe(false);
    const kinds = (verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind);
    expect(kinds).not.toContain('client_artifact');
    // The stub's literal `true` is the one branch it can take, and the brace refuses the case
    // that observed it, so the authored check's missing branch is stated and nothing is ready.
    expect(kinds).toContain('no_non_firing');
    expect(verdict.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_contract' }, refusal: 'undecided' },
    ]);
  });
});

describe('a stale dataset pin is a gap, never a pass', () => {
  const pinned: CompiledSchema = {
    schemaId: 'publish_pin',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [],
    rules: [],
    datasets: [{ tableId: 't_codes', tableVersion: 2, sha256: 'a'.repeat(64) }],
  };
  const table = {
    tableId: 't_codes',
    tableVersion: 1,
    binding: 'data' as const,
    kind: 'set' as const,
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-12-31',
    values: ['alpha'],
  };

  it('refuses a run that cannot answer the pinned version', () => {
    const verdict = verifyPublishReadiness(pinned, { datasets: [table] });
    expect(verdict.ready).toBe(false);
    expect((verdict.ready ? [] : verdict.gaps).map((gap) => gap.kind)).toEqual(['stale_dataset']);
    expect(verdict.datasetHashes).toEqual([{ tableId: 't_codes', reason: 'version_mismatch' }]);
  });

  it('refuses a pinned table no document answers at all', () => {
    const verdict = verifyPublishReadiness(pinned, { datasets: [] });
    expect(verdict.ready).toBe(false);
    expect(verdict.datasetHashes).toEqual([{ tableId: 't_codes', reason: 'missing_table' }]);
  });

  it('binds a matching document to the digest it actually hashed', () => {
    const second = { ...table, tableVersion: 2 };
    const verdict = verifyPublishReadiness(pinned, { datasets: [second] });
    expect(verdict.ready).toBe(true);
    expect(verdict.datasetHashes).toHaveLength(1);
  });
});

describe('a rehydrated artifact is refused before it decides anything', () => {
  it('refuses a device artifact a host evaluates at the server tier', () => {
    const device = compiled(validateDocument('f_a < 1000000'), { target: 'client' });
    const input = { values: { f_a: 1 } };

    for (const run of [
      () => evaluate(device, input, { tier: 'server' }),
      () => evaluateSubmission(device, input, { tier: 'server' }),
      () => describeFormState(device, input, { tier: 'server' }),
      () => createEngine(device, { input, env: { tier: 'server' } }),
    ]) {
      expect(run).toThrow(/client artifact cannot be evaluated at the server tier/);
    }

    // The pair the artifact was compiled for still evaluates, and its server rule is deferred
    // rather than credited from the client stub.
    const report = evaluate(device, input, { tier: 'client' });
    expect(report.status).toBe('DEFERRED');
  });

  it.each([
    ['a misspelled target', { target: 'Device' }],
    ['a future Expr version', { exprVersion: 2 }],
    ['a missing field list', { fields: undefined }],
  ])('refuses a rehydrated artifact with %s', (_label, patch) => {
    const broken = { ...compiled(validateDocument('f_a < 1000000')), ...patch };
    expect(() => evaluate(broken as unknown as CompiledSchema, { values: { f_a: 1 } })).toThrow(
      /Axiom: the artifact/,
    );
  });
});

/** A published revision: two fields and one validated measure, with its copy in the catalogue. */
function revisionDocument(edit: Partial<AuthoringDocument> = {}): AuthoringDocument {
  return {
    schemaId: 'publish_revision',
    schemaVersion: 1,
    exprVersion: 1,
    titleKey: 'form.title',
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', labelKey: 'field.amount' },
      { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' },
    ],
    layout: [],
    messages: {
      'form.title': { en: 'Revision' },
      'field.amount': { en: 'Amount' },
      'field.note': { en: 'Note' },
      'validate.amount': { en: 'Amount must be at least zero.' },
    },
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.amount',
        expr: 'f_amount >= 0',
      },
    ],
    ...edit,
  };
}

/** The artifact a host retains for the published revision. */
function publishedRevision(): CompiledSchema {
  const result = compile(serializeDocument(revisionDocument()));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

describe('a draft diff is the same behaviour answer the publish gate binds', () => {
  it('publishes presentation-only copy without a version bump or a migration', () => {
    const result = diffAgainstPublished(
      publishedRevision(),
      revisionDocument({
        messages: {
          ...revisionDocument().messages,
          'validate.amount': { en: 'Enter zero or more.' },
        },
      }),
    );
    expect(result.kind).toBe('diff');
    if (result.kind !== 'diff') return;
    expect(result.diff.verdict).toBe('none');
    expect(result.diff.behaviorChanged).toBe(false);
    expect(result.diff.migrations).toEqual([]);
    expect(result.diff.publishedBehaviorHash).toBe(result.diff.draftBehaviorHash);
  });

  it('refuses a rule change that does not advance the edition', () => {
    const rule = revisionDocument().rules?.[0];
    if (rule === undefined) throw new Error('the fixture lost its rule');
    const result = diffAgainstPublished(
      publishedRevision(),
      revisionDocument({ rules: [{ ...rule, expr: 'f_amount > 0' }] }),
    );
    expect(result).toEqual({
      kind: 'refused',
      refusal: { kind: 'version_not_advanced', publishedVersion: 1, draftVersion: 1 },
    });
  });

  it('refuses a dropped declaration as a removal no transform can carry', () => {
    const result = diffAgainstPublished(
      publishedRevision(),
      revisionDocument({
        schemaVersion: 2,
        fields: revisionDocument().fields.slice(0, 1),
        messages: {
          'form.title': { en: 'Revision' },
          'field.amount': { en: 'Amount' },
          'validate.amount': { en: 'Amount must be at least zero.' },
        },
      }),
    );
    expect(result).toEqual({
      kind: 'refused',
      refusal: { kind: 'removal_forbidden', removedFields: ['f_note'] },
    });
  });

  it('states the same behaviour hashes the publish gate derives', () => {
    const rule = revisionDocument().rules?.[0];
    if (rule === undefined) throw new Error('the fixture lost its rule');
    const draft = revisionDocument({
      schemaVersion: 2,
      rules: [{ ...rule, expr: 'f_amount > 0' }],
    });
    const result = diffAgainstPublished(publishedRevision(), draft);
    expect(result.kind).toBe('diff');
    if (result.kind !== 'diff') return;

    const compiledDraft = compile(serializeDocument(draft));
    if (!compiledDraft.ok) throw new Error(JSON.stringify(compiledDraft.diagnostics));
    expect(result.diff.publishedBehaviorHash).toBe(
      verifyPublishReadiness(publishedRevision()).behaviorHash,
    );
    expect(result.diff.draftBehaviorHash).toBe(
      verifyPublishReadiness(compiledDraft.schema).behaviorHash,
    );
  });
});
