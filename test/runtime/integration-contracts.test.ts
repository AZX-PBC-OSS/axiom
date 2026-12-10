import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import type { ExpressionDeclarationsInput } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateExpr, isUndetermined } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, Outcome } from '@azx-pbc/axiom-runtime';

/**
 * Two answers a host reads out of the engine, and the shortcut each of them punishes.
 *
 * The mechanics live beside the code that owns them — `test/runtime/evaluate-expr.test.ts` for the
 * undetermined answer an absent root produces, `packages/runtime/src/__tests__/report-status.test.ts`
 * for the severity fold — and these cases pin the two assemblies a host actually reads: a
 * standalone guard over an *optional* root (and a bare path, which answers a value rather than a
 * guard), and one compiled document decided from an external fact that never arrived. In each
 * case the engine is right and the host's habit — a guard value's truthiness, a report's status
 * alone — is what misreads it, so each case pins the engine's answer beside the shortcut's
 * answer.
 */

const DECLARATIONS: ExpressionDeclarationsInput = {
  context: {
    roots: [{ path: 'open_count', primitive: 'integer', nullability: 'optional' }],
  },
};

/** The verdict a host maps from one standalone guard, written the way the guides write it. */
function guardVerdict(source: string, input: EvaluationInput): Outcome | 'refused' {
  const compiled = compileExpr(source, DECLARATIONS);
  if (!compiled.ok) return 'refused';
  const guard = evaluateExpr(compiled.expression, input, {});
  if (guard.kind === 'failed') return 'UNKNOWN';
  // The outcome is read before the value: a value is a guard only once the undetermined sentinel
  // has been separated from `true` and `false`.
  return guard.kind === 'outcome' ? guard.outcome : guard.value === true ? 'PASS' : 'FAIL';
}

describe('a standalone guard', () => {
  it('answers an absent root as undetermined, never as a failure', () => {
    const compiled = compileExpr('context.open_count', DECLARATIONS);
    if (!compiled.ok) throw new Error('the guard did not compile');
    const guard = evaluateExpr(compiled.expression, { values: {}, context: {} }, {});

    // The answer is the `UNKNOWN` outcome carrying the sentinel as its value — not `false` and not
    // the `FAIL` an empty record would otherwise suggest. A host that reads the value's truthiness
    // is the only thing that turns an absent reading into a hard failure.
    if (guard.kind !== 'outcome') throw new Error(`the guard answered ${guard.kind}`);
    expect(guard.outcome).toBe('UNKNOWN');
    expect(isUndetermined(guard.value)).toBe(true);
    expect(guard.value).not.toBe(false);
    expect(guardVerdict('context.open_count', { values: {}, context: {} })).toBe('UNKNOWN');
    // An expression that reads a missing root cannot decide, so the report rule it stands for is
    // undecided rather than violated.
    expect(guardVerdict('context.open_count > 1', { values: {}, context: {} })).toBe('UNKNOWN');
  });

  it.each([
    {
      record: 'a zero count',
      source: 'context.open_count > 1',
      context: { open_count: 0 },
      verdict: 'FAIL',
    },
    {
      record: 'a positive count',
      source: 'context.open_count > 1',
      context: { open_count: 3 },
      verdict: 'PASS',
    },
    // A scalar is a value, not a guard: the guide's mapping reports a decided non-boolean as a
    // failure, which is why an author writes the comparison rather than the path alone.
    {
      record: 'a bare positive count',
      source: 'context.open_count',
      context: { open_count: 3 },
      verdict: 'FAIL',
    },
  ] as const)(
    'decides $record as $verdict rather than holding the record',
    ({ source, context, verdict }) => {
      // The determined branches, so the case above is not passing by holding everything.
      expect(guardVerdict(source, { values: {}, context })).toBe(verdict);
    },
  );

  it('refuses a root the declarations do not carry instead of answering it', () => {
    expect(guardVerdict('context.no_such_root', { values: {}, context: { open_count: 3 } })).toBe(
      'refused',
    );
  });
});

describe('a report decided from external facts', () => {
  const schema: CompiledSchema = (() => {
    const result = compile(
      JSON.stringify({
        schemaId: 's_service_request',
        schemaVersion: 1,
        exprVersion: 1,
        context: {
          roots: [
            { path: 'address_lookup', primitive: 'string', nullability: 'required' },
            { path: 'duplicate_service', primitive: 'string', nullability: 'required' },
          ],
        },
        fields: [
          { fieldId: 'f_postcode', primitive: 'string', control: 'text' },
          { fieldId: 'f_service_ref', primitive: 'string', control: 'text' },
        ],
        rules: [
          {
            ruleId: 'r_address_resolved',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_postcode',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'validate.address_resolved',
            expr: 'context.address_lookup != "not_found"',
          },
          {
            ruleId: 'r_no_confirmed_duplicate',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_service_ref',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.no_confirmed_duplicate',
            expr: 'context.duplicate_service != "confirmed"',
          },
        ],
        messages: {
          'validate.address_resolved': {
            en: 'The address service found no match for this address.',
          },
          'validate.no_confirmed_duplicate': {
            en: 'A service already exists for this address.',
          },
        },
      }),
    );
    if (!result.ok) throw new Error('the external-fact document did not compile');
    return result.schema;
  })();

  const submitted = { f_postcode: 'AB1 2CD', f_service_ref: 'S-1000' };

  it('leaves the report status at PASS while a warn rule could not be decided', () => {
    const report = evaluate(
      schema,
      { values: submitted, context: { duplicate_service: 'none' } },
      { tier: 'server' },
    );

    // The connector never answered `address_lookup`, so the rule that reads it is undecided. A
    // warn rule does not fold into the status (`RULES-1.1.5`), so the status stays PASS — which is
    // exactly why a host decides from the rules and not from the status alone.
    expect(report.rules.find((rule) => rule.ruleId === 'r_address_resolved')).toMatchObject({
      status: 'UNKNOWN',
      severity: 'warn',
    });
    expect(report.status).toBe('PASS');
  });

  it('takes the report status to UNKNOWN when the undecided reader blocks', () => {
    const report = evaluate(
      schema,
      { values: submitted, context: { address_lookup: 'found' } },
      { tier: 'server' },
    );

    // The same omission on a block rule is the opposite answer: the record is held, and the
    // status says so. Both facts together are the contract — the status is the severity fold.
    expect(report.rules.find((rule) => rule.ruleId === 'r_no_confirmed_duplicate')).toMatchObject({
      status: 'UNKNOWN',
      severity: 'block',
    });
    expect(report.status).toBe('UNKNOWN');
  });
});
