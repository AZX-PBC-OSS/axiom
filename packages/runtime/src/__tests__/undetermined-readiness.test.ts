import { describe, expect, it } from 'vitest';
import {
  createAccessWindow,
  describeFormState,
  deriveFormState,
  evaluateGate,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  ReportFacts,
  RuleResult,
} from '@azx-pbc/axiom-runtime';

/**
 * An undecided check is not a submission, and not a failure, `[RULES-2.1.1]`.
 *
 * A `validate` whose expression cannot decide anything used to vanish from readiness: the rule
 * reported `UNKNOWN`, the report folded that into `report.status: UNKNOWN`, and `verdict` still
 * said `SUBMIT`. "There is at least one row" was therefore unenforceable exactly when no row
 * existed — the case the rule is written for. Readiness now states the undecided check, refuses
 * the submission under its own verdict arm, and keeps `DEFERRED` a handoff.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const call = (op: string, args: readonly ExprNode[]): ExprNode =>
  ({
    kind: 'call',
    op,
    args,
  }) as ExprNode;
const compare = (op: '>', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});
const or = (...args: readonly ExprNode[]): ExprNode => ({ kind: 'or', args });

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_jobs',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_description', primitive: 'string', control: 'text' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
  },
  { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_missing', primitive: 'integer', control: 'integer' },
];

function schema(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'undetermined_readiness',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules,
  };
}

const ACCESS = [
  { fieldId: 'f_jobs', access: 'read_write' as const },
  { fieldId: 'f_key', access: 'read_write' as const },
  { fieldId: 'f_description', access: 'read_write' as const },
  { fieldId: 'f_amount', access: 'read_write' as const },
  { fieldId: 'f_total', access: 'read_write' as const },
];

/**
 * `len(f_jobs) > 0`, the at-least-one-row rule. An absent array makes `len` undetermined: the
 * record is not refuted, it is undecided, and the form must not submit either way.
 */
const AT_LEAST_ONE_JOB: CompiledRule = {
  ruleId: 'r_at_least_one_job',
  kind: 'validate',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.at_least_one_job',
  expr: compare('>', call('len', [path('f_jobs')]), int(0)),
};

describe('a block rule the engine could not decide', () => {
  it('refuses an at-least-one-row rule over an absent array, and submits once a row exists', () => {
    const compiled = schema([AT_LEAST_ONE_JOB]);
    const empty = describeFormState(compiled, { values: {}, access: ACCESS });

    // The report already knew: the rule did not decide.
    expect(empty.report.rules[0]?.status).toBe('UNKNOWN');
    expect(empty.report.diagnostics).toEqual([]);
    // Readiness used to say SUBMIT here, which is the one answer that let "no rows" through.
    expect(empty.blockers).toEqual([]);
    expect(empty.hasUndeterminedChecks).toBe(true);
    expect(empty.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_at_least_one_job',
        messageKey: 'validate.at_least_one_job',
      },
    ]);
    expect(empty.ready).toBe(false);
    expect(empty.verdict).toBe('UNDETERMINED');

    const one = describeFormState(compiled, {
      values: { f_jobs: [{ f_key: 'r1' }] },
      access: ACCESS,
    });
    expect(one.report.rules[0]?.status).toBe('PASS');
    expect(one.undeterminedChecks).toEqual([]);
    expect(one.hasUndeterminedChecks).toBe(false);
    expect(one.ready).toBe(true);
    expect(one.verdict).toBe('SUBMIT');
  });

  it('refuses at the one submission door with an UNDETERMINED arm', () => {
    const compiled = schema([AT_LEAST_ONE_JOB]);
    const empty = submissionVerdict(compiled, { values: {} }, {});
    // No values are projected for an undecided record: it is not a submission a host can send.
    expect(empty.outcome).toBe('UNDETERMINED');
    const one = submissionVerdict(compiled, { values: { f_jobs: [{ f_key: 'r1' }] } }, {});
    expect(one.outcome).toBe('SUBMIT');
  });

  it('leaves a server-tier rule a non-blocking handoff', () => {
    const compiled = schema([{ ...AT_LEAST_ONE_JOB, evaluateOn: 'server' }]);
    const state = describeFormState(compiled, { values: {}, access: ACCESS });
    // DEFERRED is the server's decision, not a refusal on this device (`RULES-1.1.6`).
    expect(state.report.rules[0]?.status).toBe('DEFERRED');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('leaves a warn rule an author opted out of blocking non-blocking', () => {
    const compiled = schema([{ ...AT_LEAST_ONE_JOB, severity: 'warn' }]);
    const state = describeFormState(compiled, { values: {}, access: ACCESS });
    expect(state.report.rules[0]?.status).toBe('UNKNOWN');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps an engine error a blocker, which is a different cause from an undecided answer', () => {
    const broken: CompiledRule = {
      ruleId: 'r_broken',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.broken',
      expr: call('len', [int(3)]),
    };
    const state = describeFormState(schema([broken]), { values: {}, access: ACCESS });
    expect(state.report.rules[0]?.status).toBe('UNKNOWN');
    expect(state.report.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ENGINE_ERROR');
    // The engine raised, so this is a decided refusal with a cause, not an undecided answer.
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_broken', messageKey: 'validate.broken' },
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('distinguishes an undecided block screen from a decided screen failure', () => {
    const screen = (ruleId: string, expr: ExprNode): CompiledRule => ({
      ruleId,
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: `screen.${ruleId}`,
      expr,
    });
    const undecided = describeFormState(
      schema([screen('r_review', compare('>', path('f_missing'), int(0)))]),
      { values: {}, access: ACCESS },
    );
    expect(undecided.screens[0]?.outcome).toBe('UNKNOWN');
    expect(undecided.undeterminedChecks).toEqual([
      { kind: 'screen', screenId: 'r_review', messageKey: 'screen.r_review' },
    ]);
    expect(undecided.verdict).toBe('UNDETERMINED');

    const failed = describeFormState(schema([screen('r_review', FALSE)]), {
      values: {},
      access: ACCESS,
    });
    expect(failed.screens[0]?.outcome).toBe('SCREEN_FAIL');
    expect(failed.undeterminedChecks).toEqual([]);
    expect(failed.verdict).toBe('BLOCKED');
  });
});

describe('per-row answers are stated per row', () => {
  it('states one open question for each row a validate could not decide', () => {
    const nonBlank: CompiledRule = {
      ruleId: 'r_description_len',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_jobs',
      targetFieldId: 'f_description',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.description_len',
      expr: compare('>', call('len', [path('$it.f_description')]), int(0)),
    };
    const state = describeFormState(schema([nonBlank]), {
      values: { f_jobs: [{ f_key: 'a' }, { f_key: 'b' }, { f_key: 'c' }] },
      access: ACCESS,
    });
    expect(state.report.rules.map((rule) => rule.status)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);
    // One check per row: the check shape carries `rowKey`, and collapsing the three into the
    // first leaves rows b and c's open question unpainted.
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_description_len',
        fieldId: 'f_description',
        rowKey: 'a',
        messageKey: 'validate.description_len',
      },
      {
        kind: 'rule',
        ruleId: 'r_description_len',
        fieldId: 'f_description',
        rowKey: 'b',
        messageKey: 'validate.description_len',
      },
      {
        kind: 'rule',
        ruleId: 'r_description_len',
        fieldId: 'f_description',
        rowKey: 'c',
        messageKey: 'validate.description_len',
      },
    ]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('states one blocker for each row the engine raised on, matching its diagnostic', () => {
    const broken: CompiledRule = {
      ruleId: 'r_broken',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_jobs',
      targetFieldId: 'f_description',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.broken',
      expr: call('len', [int(3)]),
    };
    const state = describeFormState(schema([broken]), {
      values: { f_jobs: [{ f_key: 'a' }, { f_key: 'b' }] },
      access: ACCESS,
    });
    expect(
      state.report.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.rowKey]),
    ).toEqual([
      ['ENGINE_ERROR', 'a'],
      ['ENGINE_ERROR', 'b'],
    ]);
    // The two diagnostics the report states and the two blockers the host paints name the same
    // rows; one blocker for two raising rows was the report and the summary disagreeing.
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_broken',
        fieldId: 'f_description',
        rowKey: 'a',
        messageKey: 'validate.broken',
      },
      {
        kind: 'rule',
        ruleId: 'r_broken',
        fieldId: 'f_description',
        rowKey: 'b',
        messageKey: 'validate.broken',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });
});

describe('a computed value the engine could not decide', () => {
  const TOTAL: CompiledRule = {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: call('sum', [
      {
        kind: 'comprehension',
        binder: { name: 'r' },
        source: path('f_jobs'),
        valueExpr: path('r.f_amount'),
      },
    ]),
  };

  it('names the blank total to the host without refusing the submission', () => {
    const compiled = schema([TOTAL]);
    const blank = describeFormState(compiled, {
      values: { f_jobs: [{ f_key: 'r1' }] },
      access: ACCESS,
    });
    // A total is a value the writer produced, not a check the respondent must satisfy: it is
    // reported so a host can show a pending figure, and it never blocks (`RULES-2.1.7`).
    expect(blank.report.rules[0]?.status).toBe('UNKNOWN');
    expect(blank.fields.find((field) => field.fieldId === 'f_total')?.computation).toEqual({
      kind: 'undetermined',
      status: 'UNKNOWN',
    });
    expect(blank.undeterminedComputations).toEqual([{ fieldId: 'f_total' }]);
    expect(blank.verdict).toBe('SUBMIT');

    const decided = describeFormState(compiled, {
      values: { f_jobs: [{ f_key: 'r1', f_amount: '10' }] },
      access: ACCESS,
    });
    expect(decided.undeterminedComputations).toEqual([]);
    expect(decided.verdict).toBe('SUBMIT');
  });
});

describe('required is presence; the non-blank question is a validate', () => {
  const requiredDescription: CompiledRule = {
    ruleId: 'r_description_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_jobs',
    targetFieldId: 'f_description',
    evaluateOn: 'client',
    expr: TRUE,
  };
  /**
   * The documented non-blank rule. `absent` answers from presence, so the absent row passes this
   * arm and `required` refuses it; `len(...) > 0` refuses the typed-then-cleared `""`. Neither
   * spelling covers both cases alone, which is why the pair is the contract. `empty` no longer
   * separates them: `""` has no content, so an `empty` arm would accept the blank value.
   */
  const nonBlankDescription: CompiledRule = {
    ruleId: 'r_description_non_blank',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_jobs',
    targetFieldId: 'f_description',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.description_non_blank',
    expr: or(
      call('absent', [path('$it.f_description')]),
      compare('>', call('len', [path('$it.f_description')]), int(0)),
    ),
  };

  it('keeps "" a value, and refuses it with the documented companion rule', () => {
    const onlyRequired = describeFormState(schema([requiredDescription]), {
      values: { f_jobs: [{ f_key: 'r1', f_description: '' }] },
      access: ACCESS,
    });
    // The primitive is presence: a typed-then-cleared text is a value the respondent entered.
    const row = onlyRequired.fields.find((field) => field.fieldId === 'f_description')?.rows?.[0];
    expect(row?.missingRequired).toBe('satisfied');
    expect(onlyRequired.verdict).toBe('SUBMIT');
  });

  it('refuses an absent description through required and a blank one through the validate', () => {
    const compiled = schema([requiredDescription, nonBlankDescription]);

    const absent = describeFormState(compiled, {
      values: { f_jobs: [{ f_key: 'r1' }] },
      access: ACCESS,
    });
    expect(
      absent.report.rules.find((rule) => rule.ruleId === 'r_description_non_blank')?.status,
    ).toBe('PASS');
    expect(
      absent.blockers.some((blocker) => blocker.kind === 'required' && blocker.rowKey === 'r1'),
    ).toBe(true);

    const blank = describeFormState(compiled, {
      values: { f_jobs: [{ f_key: 'r1', f_description: '' }] },
      access: ACCESS,
    });
    expect(
      blank.report.rules.find((rule) => rule.ruleId === 'r_description_non_blank')?.status,
    ).toBe('FAIL');
    expect(blank.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_description_non_blank',
      fieldId: 'f_description',
      rowKey: 'r1',
      messageKey: 'validate.description_non_blank',
    });

    const filled = describeFormState(compiled, {
      values: { f_jobs: [{ f_key: 'r1', f_description: 'Water damage.' }] },
      access: ACCESS,
    });
    expect(filled.blockers).toEqual([]);
    expect(filled.verdict).toBe('SUBMIT');
  });
});

describe('a required rule left undecided names each row by its typed key', () => {
  const FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_jobs',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_description', primitive: 'string', control: 'text' }],
    },
    { fieldId: 'f_absent', primitive: 'integer', control: 'integer' },
  ];
  const requiredDescription: CompiledRule = {
    ruleId: 'r_description_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_jobs',
    targetFieldId: 'f_description',
    evaluateOn: 'client',
    expr: path('f_absent'),
  };
  const compiled: CompiledSchema = {
    schemaId: 'undetermined_row_key_token',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [requiredDescription],
  };
  const result = (rowKey: string | number): RuleResult => ({
    ruleId: 'r_description_required',
    ruleHash: 'b'.repeat(64),
    kind: 'required',
    scope: 'item',
    severity: 'block',
    evaluateOn: 'client',
    status: 'UNKNOWN',
    rowKey,
  });
  // A record may hold one row keyed `1` and another keyed `"1"`: the key carries its wire type,
  // so readiness states one open question per row rather than folding the two into one.
  const input: EvaluationInput = { values: {} };
  const report: ReportFacts = {
    schemaId: 'undetermined_row_key_token',
    schemaVersion: 1,
    exprVersion: 1,
    behaviorHash: 'a'.repeat(64),
    status: 'UNKNOWN',
    accessVersion: 0,
    access: [],
    rules: [result(1), result('1')],
    diagnostics: [],
    lookups: [],
  };

  it('states both the numeric and the textual key', () => {
    const state = deriveFormState(compiled, {
      report,
      access: createAccessWindow(FIELDS, input, {}),
      computed: { get: () => undefined, getRow: () => undefined, writers: new Set() },
      input,
      rowCounts: new Map(),
      optionAvailability: new Map(),
      undecided: new Map(),
      layoutHidden: new Set(),
    });
    expect(state.undeterminedChecks).toEqual([
      { kind: 'required', fieldId: 'f_description', rowKey: 1 },
      { kind: 'required', fieldId: 'f_description', rowKey: '1' },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });
});

describe('a hidden field is not an admission condition', () => {
  const FIELDS_WITH_VEHICLE: readonly CompiledField[] = [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_vin', primitive: 'string', control: 'text' },
  ];
  const showVin: CompiledRule = {
    ruleId: 'r_show_vin',
    kind: 'visible',
    scope: 'field',
    fieldId: 'f_vin',
    evaluateOn: 'client',
    expr: path('f_flag'),
  };
  const vinValid: CompiledRule = {
    ruleId: 'r_vin',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_vin',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.vin',
    expr: { kind: 'compare', op: '==', args: [call('len', [path('f_vin')]), int(17)] },
  };
  const gate: CompiledRule = {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'gate.close',
    expr: TRUE,
    gate: {
      hard: false,
      items: [
        {
          itemId: 'i_vin',
          messageKey: 'gate.vin',
          expr: call('rule_ok', [string('r_vin')]),
        },
      ],
    },
  };
  const compiled: CompiledSchema = {
    ...schema([]),
    schemaId: 'hidden_gate_admission',
    primaryGateId: 'r_gate',
    fields: FIELDS_WITH_VEHICLE,
    rules: [showVin, vinValid, gate],
  };

  it('does not let a rule over a hidden field block the gate the host presents', () => {
    const state = describeFormState(compiled, { values: { f_flag: false, f_vin: 'SHORT' } });
    // The rule's own result is still a fact about the record, and the field is not on screen.
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_vin')?.status).toBe('FAIL');
    expect(state.fields.find((field) => field.fieldId === 'f_vin')?.visible).toBe(false);
    // The admission fold does not ask a rule whose subject the respondent cannot correct.
    const hiddenGate = state.report.gates?.['r_gate'];
    expect(
      hiddenGate !== undefined && 'items' in hiddenGate ? hiddenGate.items[0]?.status : undefined,
    ).toBe('PASS');
    expect(state.gates[0]?.outcome).toBe('OPEN');
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    const evaluated = evaluateGate(compiled, { values: { f_flag: false, f_vin: 'SHORT' } });
    expect(evaluated.hasGate ? evaluated.outcome : undefined).toBe('OPEN');
  });

  it('still blocks when the field is on screen', () => {
    const state = describeFormState(compiled, { values: { f_flag: true, f_vin: 'SHORT' } });
    const visibleGate = state.report.gates?.['r_gate'];
    expect(
      visibleGate !== undefined && 'items' in visibleGate
        ? visibleGate.items[0]?.status
        : undefined,
    ).toBe('FAIL');
    expect(state.gates[0]?.outcome).toBe('BLOCKED');
    expect(state.blockers).toContainEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'i_vin',
      messageKey: 'gate.vin',
      fields: [{ fieldId: 'f_vin' }],
    });
    expect(state.verdict).toBe('BLOCKED');
    const evaluated = evaluateGate(compiled, { values: { f_flag: true, f_vin: 'SHORT' } });
    expect(evaluated.hasGate ? evaluated.outcome : undefined).toBe('BLOCKED');
  });
});
