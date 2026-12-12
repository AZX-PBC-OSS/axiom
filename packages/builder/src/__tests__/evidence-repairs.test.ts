import { describe, expect, it } from 'vitest';
import { compile, parseScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import {
  createAuthoringStore,
  createEmptySchema,
  declaredEvidenceRepairs,
  notCausalRepairs,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore } from '@azx-pbc/axiom-builder';
import { assignmentsOf } from '../../src/evidence/cases.js';

/**
 * The evidence a declared gap asks an author to write, for every rule kind.
 *
 * `declaredEvidenceRepairs` is a pure fold over the compile's own gaps: it names the assertion or
 * the embedded case that closes each missing branch, in the vocabulary the rule kind actually
 * answers. A `validate` fires to `FAIL`, a `visible` rule fires to `PASS`, a writer's non-firing
 * branch is `UNKNOWN`, and a gate is credited only by `expect.rules`. The cases below build those
 * rules through `dispatch` and compile them, then read the repairs, so the expected values come
 * from a compiled artifact rather than a hand-built schema.
 */

function emptyStore(): AuthoringStore {
  return createAuthoringStore(
    createEmptySchema({ schemaId: 'evidence_repairs', defaultLocale: 'en', locales: ['en'] }),
  );
}

function dispatchOk(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} was refused: ${outcome.refusal.path} ${outcome.refusal.detail}`,
    );
  }
}

function compileStore(store: AuthoringStore) {
  const compiled = compile(serializeDocument(store.getState().document));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled;
}

function suiteOf(scenarios: readonly Record<string, unknown>[]): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(JSON.stringify({ suiteVersion: 1, scenarios }));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

const FIELDS: readonly AuthoringCommand[] = [
  {
    kind: 'addField',
    field: { fieldId: 'f_text', label: 'Text', primitive: 'string', control: 'text' },
  },
  {
    kind: 'addField',
    field: { fieldId: 'f_int', label: 'Count', primitive: 'integer', control: 'integer' },
  },
  {
    kind: 'addField',
    field: { fieldId: 'f_calc', label: 'Calc', primitive: 'integer', control: 'integer' },
  },
  {
    kind: 'addField',
    field: { fieldId: 'f_written', label: 'Written', primitive: 'integer', control: 'integer' },
  },
  {
    kind: 'addField',
    field: { fieldId: 'f_override', label: 'Override', primitive: 'integer', control: 'integer' },
  },
];

/** One store with a rule of every kind, each lacking its evidence. */
function everyKindStore(): AuthoringStore {
  const store = emptyStore();
  for (const command of FIELDS) dispatchOk(store, command);
  const rules: readonly AuthoringCommand[] = [
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_int',
        message: 'The count is not positive',
        expression: { mode: 'advanced', source: 'f_int > 0' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_text',
        expression: { mode: 'advanced', source: 'f_int > 0' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_text',
        expression: { mode: 'advanced', source: 'f_int > 0' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_text',
        expression: { mode: 'advanced', source: 'f_int > 0' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_compute',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_calc',
        expression: { mode: 'advanced', source: 'f_int + 1' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_default',
        kind: 'defaultCompute',
        scope: 'field',
        fieldId: 'f_written',
        overrideFieldId: 'f_override',
        expression: { mode: 'advanced', source: 'f_int' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        message: 'The gate did not pass',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_count',
              message: 'The count is too small',
              expression: { mode: 'advanced', source: 'f_int > 10' },
            },
          ],
        },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        message: 'This record needs review',
        expression: { mode: 'advanced', source: 'true' },
        referWhen: { mode: 'advanced', source: 'f_int > 10' },
        reasons: [
          {
            code: 'COUNT_REVIEW',
            message: 'The count needs a second look',
            when: { mode: 'advanced', source: 'f_int > 10' },
          },
        ],
      },
    },
  ];
  for (const command of rules) dispatchOk(store, command);
  return store;
}

function gateStore(): AuthoringStore {
  const store = emptyStore();
  dispatchOk(store, {
    kind: 'addField',
    field: { fieldId: 'f_amount', label: 'Amount', primitive: 'integer', control: 'integer' },
  });
  dispatchOk(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      message: 'The amount gate did not pass',
      expression: { mode: 'advanced', source: 'true' },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_amount',
            message: 'The amount is too small',
            expression: { mode: 'advanced', source: 'f_amount > 10' },
          },
        ],
      },
    },
  });
  return store;
}

describe('the assertion a declared gap asks for, by rule kind', () => {
  it('names each kind’s own firing and non-firing values', () => {
    const compiled = compileStore(everyKindStore());
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);

    const byRule = new Map(repairs.map((repair) => [repair.ruleId, repair]));
    expect(byRule.size).toBe(8);

    expect(byRule.get('r_validate')?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_validate', expected: 'FAIL' },
      { kind: 'rule', ruleId: 'r_validate', expected: 'PASS' },
    ]);
    for (const ruleId of ['r_visible', 'r_required', 'r_enabled']) {
      expect(byRule.get(ruleId)?.assertions).toEqual([
        { kind: 'rule', ruleId, expected: 'PASS' },
        { kind: 'rule', ruleId, expected: 'FAIL' },
      ]);
    }
    // A referral is the screen's firing branch as much as a refusal is, and the assertion states
    // the outcome the evaluation actually reached rather than a different firing outcome.
    expect(byRule.get('r_screen')?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_screen', expected: 'SCREEN_REFER' },
      { kind: 'rule', ruleId: 'r_screen', expected: 'SCREEN_PASS' },
    ]);
    expect(byRule.get('r_gate')?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_gate', expected: 'FAIL' },
      { kind: 'rule', ruleId: 'r_gate', expected: 'PASS' },
    ]);
    // A writer's firing branch is the value it produces, so the expectation is that value read
    // back from the evaluation; its non-firing branch is the one outcome it states itself.
    expect(byRule.get('r_compute')?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_compute', expected: 2 },
      { kind: 'rule', ruleId: 'r_compute', expected: 'UNKNOWN' },
    ]);
    expect(byRule.get('r_compute')?.testCases).toEqual([
      { caseId: 'r_compute_firing', expected: 2, values: { f_int: 1 } },
      { caseId: 'r_compute_non_firing', expected: 'UNKNOWN', values: {} },
    ]);
    // The walk reaches the non-firing branch first and still states the case in the gap's own
    // order: the branches a repair asks for decide the order, not the order they were found in.
    expect(byRule.get('r_validate')?.testCases).toEqual([
      { caseId: 'r_validate_firing', expected: 'FAIL', values: { f_int: 0 } },
      { caseId: 'r_validate_non_firing', expected: 'PASS', values: { f_int: 1 } },
    ]);
    expect(byRule.get('r_default')?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_default', expected: 1 },
      { kind: 'rule', ruleId: 'r_default', expected: 'UNKNOWN' },
    ]);
  });

  it('states the repair in the vocabulary of the rule and names the member to write', () => {
    const compiled = compileStore(everyKindStore());
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    const byRule = new Map(repairs.map((repair) => [repair.ruleId, repair]));

    expect(byRule.get('r_gate')?.repair).toContain('expect.rules');
    expect(byRule.get('r_gate')?.repair).toContain('"FAIL"');
    expect(byRule.get('r_compute')?.repair).toContain('"UNKNOWN"');
    expect(byRule.get('r_validate')?.repair).toContain('expect.rules');
    expect(byRule.get('r_visible')?.repair).toContain('add the cases at $.rules[1].testCases');
    expect(byRule.get('r_visible')?.repair).toContain('"PASS"');
  });
});

describe('the cases a repair writes prove the rule they are about', () => {
  it('reaches a publishable verdict for every rule kind', () => {
    const store = everyKindStore();
    const first = compileStore(store);
    const repairs = declaredEvidenceRepairs(first.declaredEvidence, first.schema);

    for (const repair of repairs) {
      for (const testCase of repair.testCases) {
        dispatchOk(store, {
          kind: 'addRuleTestCase',
          ruleId: repair.ruleId,
          testCase,
        });
      }
    }

    const compiled = compileStore(store);
    expect(compiled.declaredEvidence.gaps).toEqual([]);
    const verification = verifyPublishReadiness(compiled.schema);
    expect(verification.ready ? [] : verification.gaps).toEqual([]);
    expect(verification.ready).toBe(true);
    // Every case ran and held: a repair that recorded a failing vector would be reported here.
    expect(verification.vectors.filter((vector) => !vector.verdict.ok)).toEqual([]);
  });
});

describe("a rule over a writer's value searches the inputs that produce it", () => {
  it('proves a validate over a computed total through the fields the writer reads', () => {
    const store = emptyStore();
    for (const fieldId of ['f_qty', 'f_price', 'f_total']) {
      dispatchOk(store, {
        kind: 'addField',
        field: { fieldId, label: fieldId, primitive: 'integer', control: 'integer' },
      });
    }
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        expression: { mode: 'advanced', source: 'f_qty * f_price' },
      },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_big',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total',
        message: 'The total is too small',
        expression: { mode: 'advanced', source: 'f_total > 100' },
      },
    });

    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    const big = repairs.find((repair) => repair.ruleId === 'r_big');
    expect(big?.unprovable).toBeUndefined();
    expect(big?.testCases.map((testCase) => testCase.expected)).toEqual(['FAIL', 'PASS']);
    // The case varies the writer's inputs, never the field the writer owns.
    for (const testCase of big?.testCases ?? []) {
      expect(testCase.values).not.toHaveProperty('f_total');
      expect(Object.keys(testCase.values).length).toBeGreaterThan(0);
    }

    for (const repair of repairs) {
      for (const testCase of repair.testCases) {
        dispatchOk(store, { kind: 'addRuleTestCase', ruleId: repair.ruleId, testCase });
      }
    }
    const verification = verifyPublishReadiness(compileStore(store).schema);
    expect(verification.ready ? [] : verification.gaps).toEqual([]);
    expect(verification.ready).toBe(true);
  });
});

describe('a partial evidence set asks only for the branch it leaves', () => {
  function storeWithCase(expected: string): AuthoringStore {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        message: 'A note is required',
        expression: { mode: 'advanced', source: 'present(f_note)' },
        testCases: [{ caseId: 'c_only', values: { f_note: 'x' }, expected }],
      },
    });
    return store;
  }

  it('writes the passing branch for a timeslot presence check', () => {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: {
        fieldId: 'f_slot',
        label: 'Window',
        primitive: 'timeslot',
        control: 'timeslot',
      },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_slot_present',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_slot',
        message: 'Choose a window.',
        expression: { mode: 'advanced', source: 'present(f_slot)' },
      },
    });

    const compiled = compileStore(store);
    const repair = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema).find(
      (entry) => entry.ruleId === 'r_slot_present',
    );
    expect(repair?.testCases).toHaveLength(2);
    expect(repair?.unprovable).toBeUndefined();

    for (const testCase of repair?.testCases ?? []) {
      dispatchOk(store, { kind: 'addRuleTestCase', ruleId: 'r_slot_present', testCase });
    }
    expect(compileStore(store).declaredEvidence.gaps).toEqual([]);
  });

  it('numbers a new case past an id the rule already embeds', () => {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        message: 'A note is required',
        expression: { mode: 'advanced', source: 'present(f_note)' },
        // A hand-edited vector took the id the firing branch would mint, so the repair has to
        // move past it rather than overwrite the author's case.
        testCases: [{ caseId: 'r_note_firing', values: { f_note: 'x' }, expected: 'PASS' }],
      },
    });

    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    expect(repairs[0]?.testCases).toEqual([
      { caseId: 'r_note_firing_2', expected: 'FAIL', values: {} },
    ]);
  });

  it('asks for the firing branch when only a non-firing case is declared', () => {
    const compiled = compileStore(storeWithCase('PASS'));
    expect(compiled.declaredEvidence.gaps).toEqual([
      expect.objectContaining({ ruleId: 'r_note', kind: 'no_firing' }),
    ]);

    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    expect(repairs[0]?.assertions).toEqual([{ kind: 'rule', ruleId: 'r_note', expected: 'FAIL' }]);
  });

  it('asks for the non-firing branch when only a firing case is declared', () => {
    const compiled = compileStore(storeWithCase('FAIL'));
    expect(compiled.declaredEvidence.gaps).toEqual([
      expect.objectContaining({ ruleId: 'r_note', kind: 'no_non_firing' }),
    ]);

    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    expect(repairs[0]?.assertions).toEqual([{ kind: 'rule', ruleId: 'r_note', expected: 'PASS' }]);
  });

  it('does not ask for a branch a constant expression makes unreachable', () => {
    for (const [source, expected] of [
      ['true', 'PASS'],
      ['false', 'FAIL'],
    ] as const) {
      const store = emptyStore();
      dispatchOk(store, {
        kind: 'addField',
        field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
      });
      dispatchOk(store, {
        kind: 'addRule',
        rule: {
          ruleId: 'r_constant',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          message: 'The constant decides',
          expression: { mode: 'advanced', source },
        },
      });
      const compiled = compileStore(store);
      const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
      expect(repairs).toHaveLength(1);
      expect(repairs[0]?.assertions).toEqual([{ kind: 'rule', ruleId: 'r_constant', expected }]);
    }
  });

  it('asks for a readable expectation when a vector states the wrong value', () => {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        message: 'A note is required',
        expression: { mode: 'advanced', source: 'present(f_note)' },
        testCases: [{ caseId: 'c_unreadable', values: { f_note: 'x' }, expected: 1 }],
      },
    });
    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    const unreadable = repairs.find((repair) => repair.gap.kind === 'unreadable_expectation');

    expect(unreadable?.repair).toContain('rewrite the `expected`');
    expect(unreadable?.repair).toContain('`validate` rule');
  });

  it('leaves out a gap that names no rule of the artifact', () => {
    const compiled = compileStore(everyKindStore());
    const orphaned = {
      kind: 'declared' as const,
      gaps: [
        {
          kind: 'no_evidence' as const,
          path: '$.rules[9].testCases',
          detail: 'nothing declares this rule',
        },
        {
          kind: 'no_firing' as const,
          ruleId: 'r_absent',
          path: '$.rules[9].testCases',
          detail: 'nothing declares this rule',
        },
      ],
    };

    expect(declaredEvidenceRepairs(orphaned, compiled.schema)).toEqual([]);
  });
});

describe('a rule no embedded case can prove is named instead of offered', () => {
  function contextualStore(): AuthoringStore {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
    });
    dispatchOk(store, { kind: 'setContextRoot', root: { path: 'role', primitive: 'string' } });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_supervisor',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        message: 'A supervisor note is required',
        expression: { mode: 'advanced', source: 'context.role == "SUPERVISOR"' },
      },
    });
    return store;
  }

  it('states the dependency and writes no case that cannot hold', () => {
    const compiled = compileStore(contextualStore());
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);

    expect(repairs).toHaveLength(1);
    const [repair] = repairs;
    expect(repair?.testCases).toEqual([]);
    expect(repair?.unprovable).toEqual([
      expect.stringContaining('host-supplied context `context.role`'),
    ]);
    // The exact sentence the author reads, and the phrase that tells them why the button is gone.
    expect(repair?.repair).toContain('This check cannot be proved by a test:');
    expect(repair?.repair).toContain('context.role');
    expect(repair?.repair).toContain('scenario suite');
  });

  it('does not invent an expectation for a branch the rule can never take', () => {
    const store = emptyStore();
    dispatchOk(store, {
      kind: 'addField',
      field: { fieldId: 'f_amount', label: 'Amount', primitive: 'integer', control: 'integer' },
    });
    dispatchOk(store, {
      kind: 'addRule',
      rule: {
        ruleId: 'r_never_opens',
        kind: 'gate',
        scope: 'record',
        message: 'This gate can never open',
        expression: { mode: 'advanced', source: 'true' },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_never',
              message: 'Always refused',
              expression: { mode: 'advanced', source: 'false' },
            },
          ],
        },
      },
    });
    const compiled = compileStore(store);
    const repairs = declaredEvidenceRepairs(compiled.declaredEvidence, compiled.schema);
    const gate = repairs.find((repair) => repair.ruleId === 'r_never_opens');

    // The firing branch is provable, the non-firing branch is not; no `PASS` case is invented for it.
    expect(gate?.testCases.every((testCase) => testCase.expected !== 'PASS')).toBe(true);
    expect(gate?.assertions.every((assertion) => assertion.expected !== 'PASS')).toBe(true);
    expect(gate?.unprovable).toEqual([expect.stringContaining('make a `gate` rule not fire')]);
    expect(gate?.repair).toContain('This check cannot be proved by a test:');
  });
});

describe('a gate-verdict assertion is answered with the rule assertions that credit it', () => {
  it('answers an `expect.gates` outcome assertion with both rule branches', () => {
    const compiled = compileStore(gateStore());
    const verification = verifyPublishReadiness(compiled.schema, {
      suites: [
        suiteOf([
          {
            scenarioId: 's_small',
            given: { values: { f_amount: 1 } },
            expect: { gates: { r_gate: { outcome: 'BLOCKED' } } },
          },
        ]),
      ],
    });

    expect(verification.observedOnly).toContainEqual({
      target: { kind: 'gateOutcome', ruleId: 'r_gate' },
      refusal: 'not_causal',
    });
    const repairs = notCausalRepairs(verification, compiled.schema);
    const outcome = repairs.find((repair) => repair.target === 'gateOutcome');
    expect(outcome?.ruleId).toBe('r_gate');
    expect(outcome?.assertions).toEqual([
      { kind: 'rule', ruleId: 'r_gate', expected: 'FAIL' },
      { kind: 'rule', ruleId: 'r_gate', expected: 'PASS' },
    ]);
    expect(outcome?.repair).toContain('expect.rules');
  });

  it('answers an item assertion with the gate’s own branches, not the item’s', () => {
    const compiled = compileStore(gateStore());
    const repairs = notCausalRepairs(
      {
        observedOnly: [
          {
            target: { kind: 'gateUndeterminedItem', ruleId: 'r_gate', itemId: 'i_amount' },
            refusal: 'not_causal',
          },
        ],
      },
      compiled.schema,
    );

    expect(repairs).toEqual([
      expect.objectContaining({
        ruleId: 'r_gate',
        target: 'gateUndeterminedItem',
        assertions: [
          { kind: 'rule', ruleId: 'r_gate', expected: 'FAIL' },
          { kind: 'rule', ruleId: 'r_gate', expected: 'PASS' },
        ],
      }),
    ]);
    expect(repairs[0]?.repair).toContain('proves one item rather than the gate');
  });

  it('ignores an observation that is credited, names no gate, or names no rule', () => {
    const compiled = compileStore(gateStore());

    expect(
      notCausalRepairs(
        {
          observedOnly: [
            {
              target: { kind: 'gateStatus', ruleId: 'r_gate' },
              refusal: 'undecided',
            },
            {
              target: { kind: 'gateStatus', ruleId: 'r_absent' },
              refusal: 'not_causal',
            },
            {
              target: { kind: 'computed', fieldId: 'f_amount' },
              refusal: 'not_causal',
            },
          ],
        },
        compiled.schema,
      ),
    ).toEqual([]);
  });
});

/**
 * A candidate map that records which field lists the search reads.
 *
 * Laziness is a promise about work not done: a walk that stops early must not read the candidate
 * lists the phases it never reached would have read. Counting the reads through the map the test
 * supplies is the only observation of that promise, and it survives a refactor that caches a
 * list it has already read.
 */
class RecordingCandidates extends Map<string, readonly (WireValue | undefined)[]> {
  readonly read: string[] = [];

  override get(fieldId: string): readonly (WireValue | undefined)[] | undefined {
    this.read.push(fieldId);
    return super.get(fieldId);
  }
}

/** The leaf shape the search varies, derived so the test cannot restate a private type. */
type SearchLeaf = Parameters<typeof assignmentsOf>[0][number];

function searchLeaf(fieldId: string): SearchLeaf {
  return { field: { fieldId, primitive: 'integer' }, path: [fieldId] };
}

describe('the values search streams its phases in one deterministic order', () => {
  it('tries the empty record, the preferred values, singles, pairs, then the small product', () => {
    const leaves = [searchLeaf('f_a'), searchLeaf('f_b'), searchLeaf('f_c')];
    const candidates = new Map([
      ['f_a', [1, 2]],
      ['f_b', [3, 4]],
      ['f_c', [5, 6]],
    ]);

    expect([...assignmentsOf(leaves, candidates)]).toEqual([
      {},
      { f_a: 1, f_b: 3, f_c: 5 },
      { f_a: 2, f_b: 3, f_c: 5 },
      { f_a: 1, f_b: 4, f_c: 5 },
      { f_a: 1, f_b: 3, f_c: 6 },
      { f_a: 2, f_b: 4, f_c: 5 },
      { f_a: 2, f_b: 3, f_c: 6 },
      { f_a: 1, f_b: 4, f_c: 6 },
      { f_a: 2, f_b: 4, f_c: 6 },
    ]);
  });

  it('orders new product assignments with the first leaf outermost', () => {
    const leaves = [searchLeaf('f_a'), searchLeaf('f_b'), searchLeaf('f_c')];
    const candidates = new Map([
      ['f_a', [1, 2, 3]],
      ['f_b', [4, 5, 6]],
      ['f_c', [7, 8, 9]],
    ]);

    // Singles and pairs leave at least one preferred value, so this selects the assignments only
    // the three-leaf product can reach. Their order pins the recursion, not just its membership.
    const productOnly = [...assignmentsOf(leaves, candidates)].filter(
      (values) =>
        Object.keys(values).length === 3 &&
        values['f_a'] !== 1 &&
        values['f_b'] !== 4 &&
        values['f_c'] !== 7,
    );
    expect(productOnly).toEqual([
      { f_a: 2, f_b: 5, f_c: 8 },
      { f_a: 2, f_b: 5, f_c: 9 },
      { f_a: 2, f_b: 6, f_c: 8 },
      { f_a: 2, f_b: 6, f_c: 9 },
      { f_a: 3, f_b: 5, f_c: 8 },
      { f_a: 3, f_b: 5, f_c: 9 },
      { f_a: 3, f_b: 6, f_c: 8 },
      { f_a: 3, f_b: 6, f_c: 9 },
    ]);
  });

  it('limits pair and product phases to the first four candidates per leaf', () => {
    const leaves = [searchLeaf('f_a'), searchLeaf('f_b'), searchLeaf('f_c')];
    const candidates = new Map(
      leaves.map((leaf, index) => [
        leaf.field.fieldId,
        [1, 2, 3, 4, 5].map((value) => value + index * 10),
      ]),
    );

    const productOnly = [...assignmentsOf(leaves, candidates)].filter(
      (values) =>
        Object.keys(values).length === 3 &&
        values['f_a'] !== 1 &&
        values['f_b'] !== 11 &&
        values['f_c'] !== 21,
    );
    expect(productOnly).toHaveLength(27);
    expect(productOnly).toContainEqual({ f_a: 4, f_b: 14, f_c: 24 });
    expect(
      productOnly.every(
        (values) => values['f_a'] !== 5 && values['f_b'] !== 15 && values['f_c'] !== 25,
      ),
    ).toBe(true);

    const pairs = [...assignmentsOf(leaves.slice(0, 2), candidates)].filter(
      (values) => Object.keys(values).length === 2 && values['f_a'] !== 1 && values['f_b'] !== 11,
    );
    expect(pairs).toHaveLength(9);
    expect(pairs.every((values) => values['f_a'] !== 5 && values['f_b'] !== 15)).toBe(true);
  });

  it('spends its 512-evaluation budget on distinct assignments only, and stops there', () => {
    const leaves = Array.from({ length: 20 }, (_, index) => searchLeaf(`f_${String(index)}`));
    // Every leaf offers the absent value and the same two values, so most of the 1,772 raw
    // assignments the phases produce restate one already yielded. The 801 distinct ones exceed
    // the budget, so a budget that counted duplicates would stop short of 512 and a walk that
    // ran past the budget would yield more.
    const candidates = new Map(leaves.map((leaf) => [leaf.field.fieldId, [undefined, 1, 2]]));

    const yielded = [...assignmentsOf(leaves, candidates)];
    expect(yielded).toHaveLength(512);
    expect(new Set(yielded.map(canonicalizeRestricted)).size).toBe(512);
  });

  it('deduplicates nested record assignments built with different member insertion orders', () => {
    // When a decimal leaf (preferred absent) precedes a boolean leaf (preferred true) inside one
    // record container, single-leaf variation builds `{ f_flag: true, f_amount: '10' }` from the
    // base while the full product builds `{ f_amount: '10', f_flag: true }` from `{}`. Both name
    // the same canonical record and must spend one evaluation.
    const leaves: readonly SearchLeaf[] = [
      { field: { fieldId: 'f_amount', primitive: 'decimal' }, path: ['f_entry', 'f_amount'] },
      { field: { fieldId: 'f_flag', primitive: 'boolean' }, path: ['f_entry', 'f_flag'] },
    ];
    const candidates = new Map<string, readonly (WireValue | undefined)[]>([
      ['f_amount', [undefined, '10', '11']],
      ['f_flag', [true, undefined, false]],
    ]);

    const yielded = [...assignmentsOf(leaves, candidates)];
    const distinct = new Set(yielded.map(canonicalizeRestricted));
    expect(yielded).toHaveLength(distinct.size);
    expect(distinct.size).toBe(9);
  });

  it('reads no candidate list beyond the assignments the walk asked for', () => {
    const leaves = [searchLeaf('f_a'), searchLeaf('f_b'), searchLeaf('f_c')];
    const candidates = new RecordingCandidates(
      leaves.map((leaf) => [leaf.field.fieldId, [1, 2, 3, 4]]),
    );
    const iterator = assignmentsOf(leaves, candidates);

    expect(iterator.next().value).toEqual({});
    // The empty record needs no candidate list at all.
    expect(candidates.read).toEqual([]);

    expect(iterator.next().value).toEqual({ f_a: 1, f_b: 1, f_c: 1 });
    // The all-preferred record reads each list once; an eager search would already have read
    // them again for the single, pair and product phases it had yet to do.
    expect(candidates.read).toEqual(['f_a', 'f_b', 'f_c']);

    expect(iterator.next().value).toEqual({ f_a: 2, f_b: 1, f_c: 1 });
  });
});
