import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  artifactBehaviour,
  canonicalHash,
  canonicalizeRestricted,
  unreachableBranchOf,
} from '@azx-pbc/axiom-runtime';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import { publishReport, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { TABLE_ID, TABLE_VERSION } from './runtime-fixture.js';
import {
  authorFlow,
  compileFor,
  evidenceSuite,
  removeScratch,
  scratchDirectory,
} from './fixture.js';

const directories: string[] = [];

afterAll(async () => {
  await removeScratch(directories);
});

describe('evidence to publish', () => {
  it('covers every reachable branch of every rule and publishes the passing artifact', async () => {
    const directory = await scratchDirectory('evidence');
    directories.push(directory);

    const flow = authorFlow();
    const artifact = compileFor(flow, 'server');
    const verification = verifyPublishReadiness(artifact, {
      datasets: [flow.table],
      suites: [evidenceSuite()],
    });

    expect(verification.ready).toBe(true);
    if (!verification.ready) return;

    // Every rule the artifact carries has a case on each branch a record can reach. A required
    // rule whose condition is a literal `true` cannot reach the non-firing branch, so the
    // runtime's own firing table is the expectation rather than a table restated here.
    const coverage = new Map(verification.coverage.map((entry) => [entry.ruleId, entry]));
    for (const rule of artifact.rules ?? []) {
      const entry = coverage.get(rule.ruleId);
      expect(entry, rule.ruleId).toBeDefined();
      if (entry === undefined) continue;
      const unreachable = unreachableBranchOf(rule);
      expect(entry.firing, rule.ruleId).toBe(unreachable !== 'firing');
      expect(entry.nonFiring, rule.ruleId).toBe(unreachable !== 'non_firing');
    }

    const published = publishReport(verification);
    expect(published.ready).toBe(true);
    expect(published.behaviorHash).toBe(artifactBehaviour(artifact).behaviorHash);
    expect(canonicalHash(flow.table)).toBe(flow.tableDeclaration.sha256);
    expect(published.datasetHashes).toEqual([
      {
        tableId: TABLE_ID,
        tableVersion: TABLE_VERSION,
        tableSha256: canonicalHash(flow.table),
      },
    ]);

    // Publishing is a fold of an executed run, so two runs of one artifact, one suite and one
    // table state one report.
    const replay = verifyPublishReadiness(artifact, {
      datasets: [flow.table],
      suites: [evidenceSuite()],
    });
    expect(publishReport(replay)).toEqual(published);

    await writeFile(
      path.join(directory, 'publish-report.canonical.json'),
      canonicalizeRestricted(published),
      'utf8',
    );
  });

  it('refuses the document whose rule is missing a branch, naming the rule and the branch', async () => {
    const directory = await scratchDirectory('evidence-missing');
    directories.push(directory);

    const flow = authorFlow({ omitFiringCase: true });
    const artifact = compileFor(flow, 'server');
    const verification = verifyPublishReadiness(artifact, {
      datasets: [flow.table],
      suites: [evidenceSuite()],
    });

    expect(verification.ready).toBe(false);
    if (verification.ready) return;
    // One cause, named: the rule that lost its failing case. Nothing else in the suite changed.
    expect(verification.gaps.map((gap) => `${gap.kind}:${gap.ruleId ?? ''}`)).toEqual([
      'no_firing:r_amount_limit',
    ]);
    const [gap] = verification.gaps;
    expect(gap?.path).toBe('$.rules[0].testCases');
    expect(gap?.detail).toContain('fires');

    const refused = publishReport(verification);
    expect(refused.ready).toBe(false);
    if (refused.ready) return;
    expect(refused.gaps).toEqual(verification.gaps);

    await writeFile(
      path.join(directory, 'publish-report.canonical.json'),
      canonicalizeRestricted(refused),
      'utf8',
    );
  });

  it('carries a declaration rule’s vector on the declaration, and still refuses a rule nothing declares', async () => {
    const directory = await scratchDirectory('evidence-declaration');
    directories.push(directory);

    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'declaration_evidence', defaultLocale: 'en', locales: ['en'] }),
    );
    const added = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_case_ref',
        label: 'Case reference',
        primitive: 'string',
        control: 'text',
      },
    });
    expect(added.ok).toBe(true);
    const required = store.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_case_ref',
      declaration: { required: true },
    });
    expect(required.ok).toBe(true);

    // The declaration compiles to `r_f_case_ref_required`, which has no entry under `rules`. The
    // builder resolves the id through the compiler's declaration origins, so the case lands on
    // the declaration's own evidence member: an author can address a rule they never typed, and
    // the store never writes a rule entry for them to invent.
    const addressed = store.dispatch({
      kind: 'addRuleTestCase',
      ruleId: 'r_f_case_ref_required',
      testCase: { caseId: 'c_any', values: {}, expected: 'PASS' },
    });
    expect(addressed.ok).toBe(true);
    expect(store.getState().document.rules).toBeUndefined();
    expect(store.getState().document.fields[0]?.requiredTestCases).toEqual([
      { caseId: 'c_any', values: {}, expected: 'PASS' },
    ]);

    // A rule neither the document nor a declaration produces is still refused, by name.
    const attempt = store.dispatch({
      kind: 'addRuleTestCase',
      ruleId: 'r_absent',
      testCase: { caseId: 'c_absent', values: {}, expected: 'PASS' },
    });
    expect(attempt.ok).toBe(false);
    if (attempt.ok) return;
    expect(attempt.refusal.code).toBe('UNKNOWN_RULE');
    expect(attempt.refusal.detail).toContain('r_absent');

    await writeFile(
      path.join(directory, 'declaration-evidence-refusal.canonical.json'),
      canonicalizeRestricted(attempt.refusal),
      'utf8',
    );
  });
});
