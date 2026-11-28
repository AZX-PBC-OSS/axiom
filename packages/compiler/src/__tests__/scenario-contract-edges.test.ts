import { describe, expect, it } from 'vitest';
import {
  compile,
  compileDataset,
  parseScenarioSuite,
  runScenarioSuite,
} from '@azx-pbc/axiom-compiler';
import type { ScenarioResult, ScenarioSuiteReport } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The suite members that state an undecided item, a screen reason and a refused submission.
 *
 * These assertions pass by comparing the run against a fact the evaluation only sometimes
 * states, so a runner that read the wrong section would report a pass for a claim it never
 * compared. Each case drives the member through the parser and the runner and asserts the
 * failure direction too, because a member that cannot fail is not a claim.
 */

const TABLE = {
  tableId: 't_region',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['AU', 'NZ'],
} as const;

/**
 * A form whose gate has one decidable item and one that resolves no table, whose screen states
 * an authored reason on referral, whose signature covers a target the record can withhold, and
 * whose values sit at three depths: top-level, inside a container, and inside a list row.
 */
function document(extraRules: readonly Record<string, unknown>[] = []): Record<string, unknown> {
  return {
    schemaId: 'demo_contract_edges',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        covers: ['f_region'],
      },
      {
        fieldId: 'f_block',
        primitive: 'record',
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_code' },
        fields: [{ fieldId: 'f_row_code', primitive: 'string', control: 'text' }],
      },
    ],
    messages: {
      'validate.age': { en: 'An adult is required.' },
      'validate.note': { en: 'A note must be present.' },
      'gate.close': { en: 'Close-out.' },
      'gate.item.age': { en: 'The adult check must pass.' },
      'gate.item.region': { en: 'The region must be served.' },
      'screen.refer': { en: 'Eligibility needs review.' },
      'screen.age_review': { en: 'Age needs review.' },
    },
    datasets: [{ tableId: 't_region', tableVersion: 1 }],
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
    rules: [
      {
        ruleId: 'r_age',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_age',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.age',
        expr: 'f_age >= 18',
      },
      {
        // A list and one of its members can each be refused by their own `visible` rule. Both
        // refuse, so a member is hidden by a cascade and by a rule of its own at once.
        ruleId: 'r_rows_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_rows',
        evaluateOn: 'client',
        expr: 'false',
      },
      {
        ruleId: 'r_row_code_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_row_code',
        evaluateOn: 'client',
        expr: 'false',
      },
      {
        // Two rules can refuse the same member: one on the container, one on the member itself.
        // They read different facts, so a probe can make exactly one of them refuse.
        ruleId: 'r_block_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_block',
        evaluateOn: 'client',
        expr: 'present(f_age)',
      },
      {
        ruleId: 'r_note_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_note',
        evaluateOn: 'client',
        expr: 'present(f_block.f_note)',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'server',
        messageKey: 'gate.close',
        expr: 'rule_ok("r_age")',
        gate: {
          hard: false,
          items: [
            { itemId: 'g_age', expr: 'rule_ok("r_age")', messageKey: 'gate.item.age' },
            {
              itemId: 'g_region',
              expr: 'in_set(t_region, f_region)',
              messageKey: 'gate.item.region',
            },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'screen.refer',
        expr: 'f_age >= 18',
        referWhen: 'f_age < 21',
        reasons: [{ code: 'AGE_REVIEW', messageKey: 'screen.age_review', when: 'f_age < 21' }],
      },
      ...extraRules,
    ],
  };
}

/** The compiled artifact the document produces, with the table it names. */
function compiled(extraRules: readonly Record<string, unknown>[] = []): CompiledSchema {
  const table = compileDataset({ format: 'json', text: JSON.stringify(TABLE) });
  if (table.ok === false) throw new Error(JSON.stringify(table.diagnostics));
  const result = compile(JSON.stringify(document(extraRules)), {
    datasets: [table.dataset.declaration],
  });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** One suite over that artifact. */
function run(
  scenarios: readonly Record<string, unknown>[],
  extraRules: readonly Record<string, unknown>[] = [],
): ScenarioSuiteReport {
  const parsed = parseScenarioSuite(
    JSON.stringify({
      suiteVersion: 1,
      defaults: { accessOverlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] } },
      scenarios,
    }),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  // No table document is supplied, so the item that reads one is undecided rather than stale.
  return runScenarioSuite(compiled(extraRules), parsed.suite);
}

/** The one scenario result a suite holds. */
function only(report: ScenarioSuiteReport): ScenarioResult {
  if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
  const [first, ...rest] = report.scenarios;
  if (first === undefined || rest.length > 0) throw new Error('expected one scenario');
  return first;
}

/** A signature binding the region the record can withhold. */
const SIGNATURE = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'OWNER',
  signedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_region' }],
  dataHash: 'a'.repeat(64),
  status: 'SIGNED',
};

/** The record whose signature covers a target the caller withholds, so no submission exists. */
const WITHHELD: Record<string, unknown> = {
  values: { f_age: 30, f_region: 'AU', f_signature: SIGNATURE },
  redacted: [{ fieldId: 'f_region' }],
};

describe('an item the run cannot decide', () => {
  it('states the undecided item, and the item that decided instead', () => {
    const undecided = only(
      run([
        {
          scenarioId: 's_undecided',
          given: { values: { f_age: 30, f_region: 'AU' } },
          expect: { gates: { r_gate: { undeterminedItems: ['g_region'] } } },
        },
      ]),
    );
    expect(undecided.status).toBe('passed');
    expect(undecided.assertions).toEqual([
      {
        target: { kind: 'gateUndeterminedItem', ruleId: 'r_gate', itemId: 'g_region' },
        passed: true,
        credit: { coverageEligible: false, refusal: 'not_causal' },
      },
    ]);
    const decided = only(
      run([
        {
          scenarioId: 's_decided',
          given: { values: { f_age: 30, f_region: 'AU' } },
          expect: { gates: { r_gate: { undeterminedItems: ['g_age'] } } },
        },
      ]),
    );
    expect(decided.status).toBe('failed');
    expect(decided.assertions).toEqual([
      {
        target: { kind: 'gateUndeterminedItem', ruleId: 'r_gate', itemId: 'g_age' },
        passed: false,
        detail: 'item `g_age` decided PASS',
      },
    ]);
  });
});

describe('a reason the run states for a screen', () => {
  it('names the stated reason, and the codes it states instead', () => {
    const stated = only(
      run([
        {
          scenarioId: 's_reason',
          given: { values: { f_age: 20 } },
          expect: {
            screens: { r_screen: { outcome: 'SCREEN_REFER', reasonCodes: ['AGE_REVIEW'] } },
          },
        },
      ]),
    );
    expect(stated.status).toBe('passed');
    expect(stated.assertions).toEqual([
      expect.objectContaining({
        target: { kind: 'screenOutcome', ruleId: 'r_screen' },
        passed: true,
      }),
      {
        target: { kind: 'screenReason', ruleId: 'r_screen', code: 'AGE_REVIEW' },
        passed: true,
        credit: { coverageEligible: false, refusal: 'not_causal' },
      },
    ]);
    const missing = only(
      run([
        {
          scenarioId: 's_no_reason',
          given: { values: { f_age: 20 } },
          expect: {
            screens: { r_screen: { outcome: 'SCREEN_REFER', reasonCodes: ['NOT_DECLARED'] } },
          },
        },
      ]),
    );
    expect(missing.status).toBe('failed');
    expect(missing.assertions).toContainEqual({
      target: { kind: 'screenReason', ruleId: 'r_screen', code: 'NOT_DECLARED' },
      passed: false,
      detail: 'the screen states AGE_REVIEW, not NOT_DECLARED',
    });
  });
});

describe('a submission the projection refuses', () => {
  it('states the refusal the projection reported', () => {
    const refused = only(
      run([
        {
          scenarioId: 's_refused',
          given: WITHHELD,
          expect: { exportRefused: { code: 'SIGNATURE_COVER_EXCLUDED' } },
        },
      ]),
    );
    expect(refused.status).toBe('passed');
    expect(refused.assertions).toEqual([
      {
        target: { kind: 'exportRefused', code: 'SIGNATURE_COVER_EXCLUDED' },
        passed: true,
        credit: { coverageEligible: false, refusal: 'not_causal' },
      },
    ]);
  });

  it('refuses a refusal the projection did not report', () => {
    const wrongCode = only(
      run([
        {
          scenarioId: 's_wrong_code',
          given: WITHHELD,
          expect: { exportRefused: { code: 'SOME_OTHER_CODE' } },
        },
      ]),
    );
    expect(wrongCode.assertions).toEqual([
      {
        target: { kind: 'exportRefused', code: 'SOME_OTHER_CODE' },
        passed: false,
        detail:
          'expected the projection to refuse with SOME_OTHER_CODE, observed SIGNATURE_COVER_EXCLUDED',
      },
    ]);
    // A record whose signature coverage holds projects a submission, which no refusal states.
    const projected = only(
      run([
        {
          scenarioId: 's_projected',
          given: { values: { f_age: 30, f_region: 'AU', f_signature: SIGNATURE } },
          expect: { exportRefused: { code: 'SIGNATURE_COVER_EXCLUDED' } },
        },
      ]),
    );
    expect(projected.status).toBe('failed');
    expect(projected.assertions).toEqual([
      {
        target: { kind: 'exportRefused', code: 'SIGNATURE_COVER_EXCLUDED' },
        passed: false,
        detail: 'the submission projection succeeded',
      },
    ]);
    // A submission expectation on a refused projection states nothing: there is no member to
    // carry, so the refusal is the observed answer.
    const carried = only(
      run([
        {
          scenarioId: 's_carried',
          given: WITHHELD,
          expect: { exportSubmission: { includes: ['f_region'] } },
        },
      ]),
    );
    expect(carried.assertions).toEqual([
      {
        target: { kind: 'exportIncludes', fieldId: 'f_region' },
        passed: false,
        detail: 'the submission projection refused with SIGNATURE_COVER_EXCLUDED',
      },
    ]);
  });
});

describe('a submission projection that cannot be computed', () => {
  it('does not turn an engine error into an ordinary export refusal', () => {
    const base = compiled();
    const invalid: CompiledSchema = {
      ...base,
      rules: [
        ...(base.rules ?? []),
        {
          ruleId: 'r_unaddressable_writer',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'integer', value: 1 },
        },
      ],
    };
    const parsed = parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's_invalid_artifact',
            given: { values: { f_age: 30, f_rows: [] } },
            expect: { exportRefused: { code: 'ENGINE_ERROR' } },
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(() => runScenarioSuite(invalid, parsed.suite)).toThrow('no targetFieldId');
  });
});

describe('a submission expectation on a value its container carries', () => {
  it('reads the member where the declaration nests it', () => {
    // The projection carries `f_note` inside `f_block`'s object. An assertion that looked for a
    // top-level `f_note` key reports a value the submission carries as absent.
    const nested = only(
      run([
        {
          scenarioId: 's_nested',
          given: { values: { f_age: 30, f_block: { f_note: 'hello' } } },
          expect: {
            exportSubmission: { includes: ['f_block', 'f_note'], values: { f_note: 'hello' } },
          },
        },
      ]),
    );
    expect(nested.status).toBe('passed');
    expect(nested.assertions.map((assertion) => assertion.passed)).toEqual([true, true, true]);
  });

  it('refuses to state an absence for a member the submission carries', () => {
    const carried = only(
      run([
        {
          scenarioId: 's_nested_excluded',
          given: { values: { f_age: 30, f_block: { f_note: 'hello' } } },
          expect: { exportSubmission: { excludes: ['f_note'] } },
        },
      ]),
    );
    expect(carried.status).toBe('failed');
    expect(carried.assertions).toEqual([
      {
        target: { kind: 'exportExcludes', fieldId: 'f_note' },
        passed: false,
        detail: 'the submission carries `f_note`',
      },
    ]);
  });

  it('states a member its container withholds as absent', () => {
    // The positive control for the case above: a redacted member is genuinely absent from the
    // container the projection writes, so `excludes` holds.
    const withheld = only(
      run([
        {
          scenarioId: 's_nested_withheld',
          given: {
            values: { f_age: 30, f_block: { f_note: 'hello' } },
            redacted: [{ fieldId: 'f_note' }],
          },
          expect: { exportSubmission: { excludes: ['f_note'] } },
        },
      ]),
    );
    expect(withheld.status).toBe('passed');
  });

  it('refuses an export assertion on a value the submission carries once per row', () => {
    // No export assertion carries a row key, so a list member is not addressable at all. A flat
    // key lookup reports `excludes` as satisfied for every row the submission carries.
    const report = run([
      {
        scenarioId: 's_row_member',
        given: { values: { f_age: 30, f_rows: [{ f_row_code: 'a' }] } },
        expect: { exportSubmission: { excludes: ['f_row_code'] } },
      },
    ]);
    expect(report.status).toBe('invalid');
    if (report.status !== 'invalid') return;
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        detail: expect.stringContaining('once per row'),
      }),
    ]);
  });
});

describe('a hidden field with more than one cause', () => {
  it('refuses credit for a hide a cascade shares with the member rule', () => {
    // The member's own `visible` rule refused it, and so did the rule on its container: the
    // value would be hidden even had the member rule passed, so the pair is ambiguity.
    const cascaded = only(
      run([
        {
          scenarioId: 's_cascade',
          given: { values: { f_block: {} } },
          expect: { hiddenFields: ['f_note'] },
        },
      ]),
    );
    expect(cascaded.status).toBe('passed');
    expect(cascaded.assertions).toEqual([
      {
        target: { kind: 'fieldHidden', fieldId: 'f_note' },
        passed: true,
        credit: { coverageEligible: false, refusal: 'ambiguous' },
      },
    ]);
  });

  it('refuses credit when single-target and multi-target rules both refuse the field', () => {
    const result = only(
      run(
        [
          {
            scenarioId: 's_two_direct_causes',
            given: { values: { f_age: 30, f_block: {} } },
            expect: { hiddenFields: ['f_note'] },
          },
        ],
        [
          {
            ruleId: 'r_shared_visible',
            kind: 'visible',
            scope: 'record',
            fieldIds: ['f_age', 'f_note'],
            evaluateOn: 'client',
            expr: 'false',
          },
        ],
      ),
    );
    expect(result.assertions).toEqual([
      {
        target: { kind: 'fieldHidden', fieldId: 'f_note' },
        passed: true,
        credit: { coverageEligible: false, refusal: 'ambiguous' },
      },
    ]);
  });

  it('credits the one rule that decides the member when no container hides it', () => {
    // The positive control: the container is visible, so the member rule is the only cause.
    const direct = only(
      run([
        {
          scenarioId: 's_direct',
          given: { values: { f_age: 30, f_block: {} } },
          expect: { hiddenFields: ['f_note'] },
        },
      ]),
    );
    expect(direct.status).toBe('passed');
    expect(direct.assertions).toEqual([
      {
        target: { kind: 'fieldHidden', fieldId: 'f_note' },
        passed: true,
        credit: {
          coverageEligible: true,
          subject: { kind: 'rule', ruleId: 'r_note_visible' },
          fired: false,
        },
      },
    ]);
  });
});

describe('a hidden list member with more than one cause', () => {
  it('refuses credit when the list is hidden as well as the member', () => {
    // The member's own `visible` rule refused it, and so did the rule on the list that holds it.
    // The value would be hidden even had the member rule passed, so the member rule is not the
    // witness — the same cascade rule that decides a record member decides this one.
    const cascaded = only(
      run([
        {
          scenarioId: 's_row_cascade',
          given: { values: { f_age: 30, f_rows: [{ f_row_code: 'a' }] } },
          expect: { hiddenFields: ['f_row_code'] },
        },
      ]),
    );
    expect(cascaded.status).toBe('passed');
    expect(cascaded.assertions).toEqual([
      {
        target: { kind: 'fieldHidden', fieldId: 'f_row_code' },
        passed: true,
        credit: { coverageEligible: false, refusal: 'ambiguous' },
      },
    ]);
  });
});
