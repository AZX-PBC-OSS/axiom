import { describe, expect, it } from 'vitest';
import {
  canonicalReport,
  compileExampleSource,
  evaluateExample,
  loadExample,
  resultOf,
} from './support.js';

/**
 * A server-tier check the device defers, and the readiness verdict before and after it settles.
 *
 * At the client tier the report is `DEFERRED` and readiness is a handoff: `SUBMIT` with
 * `hasDeferredChecks`. At the server tier the same record decides the rule, which fails, so
 * readiness moves to `BLOCKED` and names the rule.
 */

const example = loadExample('deferred-check');

describe('the deferred check capability example', () => {
  it('compiles the authored document to the committed artifact', () => {
    const compiled = compileExampleSource(example);
    if (!compiled.ok) throw new Error(compiled.problems);
    expect(compiled.text).toBe(example.artifactText);
  });

  it('defers the check and reports a local handoff, never a server guess', () => {
    const evaluated = evaluateExample(example, example.input, { tier: 'client' });

    expect(canonicalReport(evaluated.report)).toBe(canonicalReport(example.expectedReport));
    expect(evaluated.report.status).toBe('DEFERRED');
    expect(resultOf(evaluated.report, 'r_server_limit').status).toBe('DEFERRED');
    expect(evaluated.report.diagnostics).toContainEqual({
      code: 'DEFERRED_SERVER_CHECK',
      severity: 'info',
      messageKey: 'runtime.deferred_server_check',
      ruleId: 'r_server_limit',
      fieldId: 'f_amount',
    });
    expect(evaluated.readiness.verdict).toBe('SUBMIT');
    expect(evaluated.readiness.hasDeferredChecks).toBe(true);
    expect(evaluated.readiness.blockers).toEqual([]);
  });

  it('settles on the host and names the rule when the check fails there', () => {
    const settled = evaluateExample(example, example.input, { tier: 'server' });

    expect(settled.report.status).toBe('FAIL');
    expect(resultOf(settled.report, 'r_server_limit').status).toBe('FAIL');
    expect(settled.readiness.verdict).toBe('BLOCKED');
    expect(settled.readiness.hasDeferredChecks).toBe(false);
    expect(settled.readiness.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_server_limit',
      fieldId: 'f_amount',
      messageKey: 'validate.server_limit',
    });
  });
});
