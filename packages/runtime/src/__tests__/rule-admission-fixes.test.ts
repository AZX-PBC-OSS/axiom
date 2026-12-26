import { describe, expect, it } from 'vitest';
import {
  describeFormState,
  evaluate,
  evaluateGate,
  evaluateReadiness,
  exportSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  CallOperator,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  FormBlocker,
  GateItemDeclaration,
} from '@azx-pbc/axiom-runtime';

/**
 * The admission folds, readiness and the gate door read one classification.
 *
 * Each case is one audit finding: a conditional rule inside a step fold, a gate or requirement
 * whose severity opts out of blocking, a held value the option domain refuses, a screen that
 * refers, and a declared cardinality bound `evaluateGate` used to miss. The artifact is built
 * by hand so the case states exactly the fact under test, not a compiler convenience.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const call = (op: CallOperator, args: readonly ExprNode[]): ExprNode => ({
  kind: 'call',
  op,
  args,
});
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
  extra: Partial<CompiledSchema> = {},
): CompiledSchema {
  return {
    schemaId: 'admission_fixes',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
    ...extra,
  };
}

function gate(
  items: readonly GateItemDeclaration[],
  severity?: 'block' | 'warn' | 'info',
): CompiledRule {
  return {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    ...(severity === undefined ? {} : { severity }),
    messageKey: 'gate.blocked',
    expr: TRUE,
    gate: { hard: false, items },
  };
}

function blockersOf(
  blockers: readonly FormBlocker[],
  kind: FormBlocker['kind'],
): readonly FormBlocker[] {
  return blockers.filter((blocker) => blocker.kind === kind);
}

describe('a hidden value', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      onHide: 'exclude',
      rowKey: { mode: 'natural', fieldId: 'f_note' },
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    },
  ];
  const values = { f_show: false, f_rows: [{ f_note: 'secret' }] };

  it('never carries a value hidden by a container rule', () => {
    // The supported spelling hides the container; its row values are then excluded by the
    // array's `onHide` policy.
    const hiddenByContainer = schema(fields, [
      {
        ruleId: 'r_f_rows_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_rows',
        evaluateOn: 'client',
        expr: path('f_show'),
      },
    ]);
    expect(exportSubmission(hiddenByContainer, { values })).toEqual({ f_show: false });
  });

  it('never carries a row value a hand-built item-scoped visible rule hides', () => {
    // A hand-built artifact can still carry the shape the compiler refuses. Visibility is
    // decided per declaration, so the member is withheld for every row when any row's rule
    // fails; over-hiding is the fail-closed reading, and the withheld value never travels.
    const itemVisible = schema(
      fields,
      [
        {
          ruleId: 'r_f_note_visible',
          kind: 'visible',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          evaluateOn: 'client',
          expr: path('f_show'),
        },
      ],
      { onHide: 'exclude' },
    );
    expect(JSON.stringify(exportSubmission(itemVisible, { values }))).not.toContain('secret');
  });
});

describe('rule_ok_in over a step with conditional rules', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_show', primitive: 'boolean', control: 'switch' },
    { fieldId: 'f_a', primitive: 'string', control: 'text' },
    { fieldId: 'f_b', primitive: 'string', control: 'text' },
  ];
  const compiled = schema(
    fields,
    [
      {
        ruleId: 'r_f_a_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_a',
        evaluateOn: 'client',
        expr: path('f_show'),
      },
      {
        ruleId: 'r_f_b_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_b',
        evaluateOn: 'client',
        expr: path('f_show'),
      },
      gate([
        { itemId: 'g_step', expr: call('rule_ok_in', [string('s_one')]), messageKey: 'g.step' },
      ]),
    ],
    {
      primaryGateId: 'r_gate',
      layout: [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 's_one',
              titleKey: 'step.one',
              columns: 1,
              children: [
                { kind: 'field', fieldId: 'f_show', colSpan: 1 },
                { kind: 'field', fieldId: 'f_a', colSpan: 1 },
                { kind: 'field', fieldId: 'f_b', colSpan: 1 },
              ],
            },
          ],
        },
      ],
    },
  );
  const values = { f_show: false };

  it('folds a hidden field’s branch FAIL as PASS, not as a step failure', () => {
    const report = evaluate(compiled, { values }, {});
    const gateReport = report.gates?.['r_gate'];
    if (gateReport === undefined || !('items' in gateReport)) {
      throw new Error('the gate reported no items');
    }
    expect(gateReport.items[0]?.status).toBe('PASS');
  });

  it('leaves a complete form submittable', () => {
    expect(describeFormState(compiled, { values }).verdict).toBe('SUBMIT');
  });
});

describe('severity on a gate', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'switch' },
  ];
  const values = { f_flag: false };

  it.each(['warn', 'info'] as const)('a %s gate never makes the verdict BLOCKED', (severity) => {
    const compiled = schema(fields, [
      gate([{ itemId: 'g_flag', expr: path('f_flag'), messageKey: 'g.flag' }], severity),
      {
        ruleId: 'r_nb',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.nb',
        expr: call('no_blocking', [string('gate')]),
      },
    ]);
    const state = describeFormState(compiled, { values });
    expect(state.gates[0]?.severity).toBe(severity);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    // `no_blocking("gate")` is the spec's second spelling of the same fold, and `[RULES-1.1.5]`
    // makes the two agree.
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_nb')?.status).toBe('PASS');
  });

  it('a block gate still refuses', () => {
    const compiled = schema(fields, [
      gate([{ itemId: 'g_flag', expr: path('f_flag'), messageKey: 'g.flag' }], 'block'),
    ]);
    const state = describeFormState(compiled, { values });
    expect(state.verdict).toBe('BLOCKED');
    expect(blockersOf(state.blockers, 'gate')).toHaveLength(1);
  });

  it('a failing warn primary gate reports BLOCKED on the gate door but leaves readiness SUBMIT', () => {
    const compiled = schema(
      fields,
      [gate([{ itemId: 'g_flag', expr: path('f_flag'), messageKey: 'g.flag' }], 'warn')],
      { primaryGateId: 'r_gate' },
    );

    const state = describeFormState(compiled, { values });
    expect(state.verdict).toBe('SUBMIT');
    expect(state.blockers).toEqual([]);
    expect(state.gates[0]).toMatchObject({
      severity: 'warn',
      status: 'FAIL',
      outcome: 'BLOCKED',
    });

    const readiness = evaluateReadiness(compiled, { values });
    expect(readiness.verdict).toBe('SUBMIT');
    expect(readiness.blockers).toEqual([]);

    expect(submissionVerdict(compiled, { values }).outcome).toBe('SUBMIT');

    const gateEvaluation = evaluateGate(compiled, { values });
    expect(gateEvaluation.hasGate).toBe(true);
    if (gateEvaluation.hasGate) expect(gateEvaluation.outcome).toBe('BLOCKED');
  });
});

describe('severity on a required rule', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ];

  it.each(['warn', 'info'] as const)(
    'a %s requirement renders as required but does not block',
    (severity) => {
      const compiled = schema(fields, [
        {
          ruleId: 'r_f_note_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_note',
          severity,
          evaluateOn: 'client',
          expr: TRUE,
        },
      ]);
      const state = describeFormState(compiled, { values: {} });
      const field = state.fields[0];
      expect(field?.required).toBe(true);
      expect(field?.missingRequired).toBe('missing');
      expect(state.blockers).toEqual([]);
      expect(state.verdict).toBe('SUBMIT');
    },
  );

  it('a block requirement still refuses', () => {
    const compiled = schema(fields, [
      {
        ruleId: 'r_f_note_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'block',
        evaluateOn: 'client',
        expr: TRUE,
      },
    ]);
    const state = describeFormState(compiled, { values: {} });
    expect(state.verdict).toBe('BLOCKED');
    expect(blockersOf(state.blockers, 'required')).toHaveLength(1);
  });
});

describe('a BLOCKED verdict names every cause', () => {
  it('names a held value the option domain refuses', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'a', labelKey: 'option.a' },
            { code: 'b', labelKey: 'option.b' },
          ],
        },
      ],
      [],
    );
    const state = describeFormState(compiled, { values: { f_choice: 'zzz' } });
    expect(state.verdict).toBe('BLOCKED');
    expect(state.blockers).toEqual([{ kind: 'invalidOption', fieldId: 'f_choice', value: 'zzz' }]);
  });

  it('names a block screen that decides SCREEN_REFER', () => {
    const compiled = schema(
      [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      [
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'screen.refer',
          expr: TRUE,
          referWhen: TRUE,
        },
      ],
    );
    const state = describeFormState(compiled, { values: {} });
    expect(state.screens[0]?.outcome).toBe('SCREEN_REFER');
    expect(state.verdict).toBe('BLOCKED');
    expect(state.blockers).toEqual([
      {
        kind: 'screen',
        screenId: 'r_screen',
        outcome: 'SCREEN_REFER',
        messageKey: 'screen.refer',
        reasons: [],
      },
    ]);
  });
});

describe('evaluateGate sees declared blocking facts', () => {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'switch' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      minItems: 2,
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
    },
  ];
  const compiled = schema(
    fields,
    [
      {
        ruleId: 'r_flag_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_flag',
        severity: 'block',
        evaluateOn: 'client',
        expr: TRUE,
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'gate.blocked',
        expr: TRUE,
        gate: {
          hard: true,
          items: [
            {
              itemId: 'g_rule',
              expr: call('rule_ok', [string('r_flag_required')]),
              messageKey: 'g.rule',
            },
          ],
        },
      },
    ],
    { primaryGateId: 'r_gate' },
  );
  const values = { f_flag: true, f_rows: [{ f_code: 'a' }] };

  it('refuses OPEN when a decided cardinality blocker holds', () => {
    const state = describeFormState(compiled, { values });
    expect(state.verdict).toBe('BLOCKED');
    expect(blockersOf(state.blockers, 'cardinality')).toEqual([
      { kind: 'cardinality', fieldId: 'f_rows', bound: 'minItems', count: 1, limit: 2 },
    ]);

    const decision = evaluateGate(compiled, { values }, {});
    if (!decision.hasGate) throw new Error('the artifact declares a gate');
    expect(decision.outcome).toBe('BLOCKED');
  });
});
