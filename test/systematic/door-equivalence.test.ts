import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { EvaluationReport, SubmissionTrust } from '@azx-pbc/axiom-runtime';
import { artifactArbitrary, recordArbitrary } from '../property/evaluator-generators.js';
import { announce, assertProperty, summarize, SYSTEMATIC_RUNS } from '../support/systematic.js';

/**
 * Door equivalence: the three public ways to ask what a record decides answer the same question.
 *
 * `evaluate` is the stateless report door; `evaluateSubmission` is the host boundary that admits
 * an untrusted body and seals the same report; `submissionVerdict` is the readiness fold a host
 * gates on. For one artifact and one record they must agree on everything the artifact decides:
 * every rule's status, the report body, the set of blocking facts and the verdict.
 *
 * **The exclusions, stated rather than skipped.**
 *
 * - `submissionVerdict` returns `ReportFacts`, the body without a seal; it has no `reportHash`
 *   by design, because a second digest could disagree with the one `evaluateSubmission` states.
 *   The hash is therefore compared only between `evaluate` and `evaluateSubmission`, and the
 *   verdict's report body is compared to the same body with the seal removed.
 * - The body is `{ values }` only. `evaluate` accepts an `EvaluationInput` that may name an
 *   overlay, a redaction list or session writes; the submission doors read those from the host's
 *   `authority`, not from the body. Supplying them through the two doors' different seams would
 *   compare two authorities rather than two doors, so this property states the overlap — a
 *   record with no host access facts — and does not claim anything about a stated overlay.
 * - The submission doors receive an explicit `trusted-host` stance, because that is the stance
 *   under which a caller-constructed record is admissible; the property is about the decided
 *   facts, not about the refusal a client body would earn under the unstated default.
 */

const TRUST: SubmissionTrust = {
  kind: 'trusted-host',
  reason: 'systematic door equivalence: the record was constructed by this process',
};

/** The own enumerable members of a report, with the seal removed. */
function unsealed(report: EvaluationReport): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(report).filter(([key]) => key !== 'reportHash'));
}

function ruleStatuses(report: { readonly rules: EvaluationReport['rules'] }): readonly string[] {
  return report.rules.map((rule) => `${rule.ruleId}:${rule.status}:${rule.kind}:${rule.severity}`);
}

function blockersOf(form: { readonly blockers: readonly unknown[] }): string {
  return canonicalizeRestricted(form.blockers);
}

beforeAll(() => {
  announce('door-equivalence');
});

describe('door equivalence', () => {
  it('agrees on rule statuses, blocking facts, body bytes and verdict', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'evaluate, evaluateSubmission and submissionVerdict decide the same facts',
      area: 'doors',
      arbitrary: fc.tuple(artifactArbitrary, recordArbitrary),
      render: ([artifact, values]) => `artifact ${artifact.schemaId} with ${summarize(values)}`,
      regression: ([artifact, values]) =>
        [
          `const artifact = readArtifact(${JSON.stringify(artifact)});`,
          'expect(artifact.ok).toBe(true);',
          'if (!artifact.ok) return;',
          `const values = ${JSON.stringify(values)};`,
          'const trust = { kind: "trusted-host", reason: "regression replay" };',
          'const evaluated = evaluate(artifact.artifact, { values }, {});',
          'const submission = evaluateSubmission(artifact.artifact, { values }, {}, {}, trust);',
          'expect(submission.ok).toBe(true);',
          'if (!submission.ok) return;',
          'const decision = submissionVerdict(artifact.artifact, { values }, {}, {}, trust);',
          'expect(decision.outcome).not.toBe("REFUSED");',
          'if (decision.outcome === "REFUSED") return;',
          'const statuses = (report) => report.rules.map((rule) => `${rule.ruleId}:${rule.status}`);',
          'expect(statuses(submission.report)).toEqual(statuses(evaluated));',
          'expect(statuses(decision.report)).toEqual(statuses(evaluated));',
          'expect(decision.outcome).toBe(describeFormState(artifact.artifact, { values }, {}).verdict);',
        ].join('\n'),
      imports: [
        'import {',
        '  canonicalizeRestricted,',
        '  describeFormState,',
        '  evaluate,',
        '  evaluateSubmission,',
        '  submissionVerdict,',
        "} from '@azx-pbc/axiom-runtime';",
        "import { readArtifact } from '@azx-pbc/axiom-runtime';",
      ],
      predicate: ([artifact, values]) => {
        const evaluated: EvaluationReport = evaluate(artifact, { values }, {});
        const submission = evaluateSubmission(artifact, { values }, {}, {}, TRUST);
        expect(
          submission.outcome === 'evaluated',
          submission.outcome === 'evaluated'
            ? undefined
            : `evaluateSubmission refused a record evaluate admitted: ${submission.refusal.detail}`,
        ).toBe(true);
        if (submission.outcome === 'refused') return;
        const decision = submissionVerdict(artifact, { values }, {}, {}, TRUST);
        expect(decision.outcome).not.toBe('REFUSED');
        if (decision.outcome === 'REFUSED') return;

        const form = describeFormState(artifact, { values }, {});

        // Rule decisions and the report status are artifact-decidable facts.
        expect(ruleStatuses(submission.report)).toEqual(ruleStatuses(evaluated));
        expect(ruleStatuses(decision.report)).toEqual(ruleStatuses(evaluated));
        expect(submission.report.status).toBe(evaluated.status);
        expect(decision.report.status).toBe(evaluated.status);

        // The sealed body is the same bytes; only the verdict door omits the seal.
        expect(canonicalizeRestricted(unsealed(submission.report))).toBe(
          canonicalizeRestricted(unsealed(evaluated)),
        );
        expect(canonicalizeRestricted(decision.report)).toBe(
          canonicalizeRestricted(unsealed(evaluated)),
        );
        expect(submission.report.reportHash).toBe(evaluated.reportHash);

        // Blocking facts and the verdict are the readiness fold, not a second opinion.
        expect(blockersOf(decision.form)).toBe(blockersOf(form));
        expect(decision.outcome).toBe(form.verdict);
        expect(decision.form.hasUndeterminedChecks).toBe(form.hasUndeterminedChecks);
        expect(decision.form.undeterminedChecks.length).toBe(form.undeterminedChecks.length);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });
});
