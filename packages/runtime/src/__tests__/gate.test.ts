import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  evaluate,
  evaluateGate,
  explain,
  gateInputHash,
  gateItemsOf,
} from '@azx-pbc/axiom-runtime';
import { foldScreen, screenStatus } from '../eval/report/fold.js';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledRule,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  FieldAccess,
  GateOverride,
  Outcome,
  ScreenOutcome,
} from '@azx-pbc/axiom-runtime';

/**
 * Gate, screen and audit behaviour of the stateless surface: `rule_ok`/`no_blocking`,
 * structured `screen.reasons[]`, the read-only gate policy, approved `GateOverride`
 * records and `explain()`.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const rule = (ruleId: string): ExprNode => ({
  kind: 'call',
  op: 'rule_ok',
  args: [{ kind: 'literal', domain: 'string', value: ruleId }],
});
const blocking = (kind: string): ExprNode => ({
  kind: 'call',
  op: 'no_blocking',
  args: [{ kind: 'literal', domain: 'string', value: kind }],
});

/**
 * A compiled artifact of these rules.
 *
 * A fixture that declares one gate designates it, which is what the compiler emits for a
 * document that declares one; a fixture that declares several passes the gate its case is
 * about, and one that passes none is an artifact whose report names no primary.
 */
function schema(
  rules: readonly CompiledRule[],
  options: { readonly primaryGateId?: string } = {},
): CompiledSchema {
  const gateIds = rules.filter((rule) => rule.kind === 'gate').map((rule) => rule.ruleId);
  const primaryGateId = options.primaryGateId ?? (gateIds.length === 1 ? gateIds[0] : undefined);
  return {
    schemaId: 'test_gate_schema',
    schemaVersion: 2,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ],
    ...(primaryGateId === undefined ? {} : { primaryGateId }),
    rules,
  };
}

function validate(
  ruleId: string,
  expr: ExprNode,
  severity: 'block' | 'warn' | 'info' = 'block',
): CompiledRule {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity,
    evaluateOn: 'client',
    messageKey: 'validate.check',
    expr,
  };
}

interface GateOptions {
  readonly hard?: boolean;
  readonly onReadOnlyError?: 'defer' | 'warn' | 'block';
  /** The condition that turns the gate off, when the case declares one. */
  readonly activeWhen?: ExprNode;
}

function gateNamed(
  ruleId: string,
  items: readonly { readonly itemId: string; readonly expr: ExprNode }[],
  options: GateOptions = {},
): CompiledRule {
  return {
    ruleId,
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'gate.blocked',
    expr: TRUE,
    gate: {
      hard: options.hard ?? false,
      items: items.map((item) => ({ ...item, messageKey: `gate.${item.itemId}` })),
      ...(options.activeWhen === undefined ? {} : { activeWhen: options.activeWhen }),
      ...(options.onReadOnlyError === undefined
        ? {}
        : { onReadOnlyError: options.onReadOnlyError }),
    },
  };
}

/** The one gate most fixtures declare. */
function gate(
  items: readonly { readonly itemId: string; readonly expr: ExprNode }[],
  options: GateOptions = {},
): CompiledRule {
  return gateNamed('r_gate', items, options);
}

function reportStatusOf(compiled: CompiledSchema, input: EvaluationInput, env: EvaluationEnv) {
  return evaluate(compiled, input, env);
}

/** The one gate these fixtures declare. */
function gateOf(report: EvaluationReport) {
  return report.gates?.['r_gate'];
}

/** The one screen these fixtures declare. */
function screenOf(report: EvaluationReport) {
  return report.screens?.['r_screen'];
}

describe('rule_ok and no_blocking', () => {
  it('reports the referenced rule outcome in the gate item', () => {
    const compiled = schema([
      validate('r_amount', {
        kind: 'compare',
        op: '>',
        args: [path('f_amount'), { kind: 'literal', domain: 'decimal', value: '0' }],
      }),
      gate([{ itemId: 'g_amount', expr: rule('r_amount') }]),
    ]);
    const report = reportStatusOf(compiled, { values: { f_amount: '5' } }, {});
    // The item names the rule it folds rather than a path, so it reports no field of its own
    // what it depends on is `explain()`'s `dependsOnRules`, and the item result repeats the
    // rule id so a consumer can map it without parsing the expression.
    expect(gateItemsOf(gateOf(report))).toEqual([
      { itemId: 'g_amount', ruleId: 'r_amount', status: 'PASS', messageKey: 'gate.g_amount' },
    ]);
    expect(report.status).toBe('PASS');

    const failed = reportStatusOf(compiled, { values: { f_amount: '0' } }, {});
    expect(gateItemsOf(gateOf(failed))[0]?.status).toBe('FAIL');
    expect(failed.status).toBe('FAIL');
  });

  it('does not erase an undecided referenced rule into false', () => {
    // a rule that could not be decided lifts to its own sentinel, so the
    // gate item is UNKNOWN rather than a decided FAIL.
    const compiled = schema([
      validate('r_amount', {
        kind: 'compare',
        op: '>',
        args: [path('f_amount'), { kind: 'literal', domain: 'decimal', value: '0' }],
      }),
      gate([{ itemId: 'g_amount', expr: rule('r_amount') }]),
    ]);
    const report = reportStatusOf(compiled, { values: {} }, {});
    expect(gateItemsOf(gateOf(report))[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(['UNDETERMINED']);
  });

  it('folds only block-severity rules of the named kind', () => {
    const warnFailure = schema([
      validate('r_warn', FALSE, 'warn'),
      gate([{ itemId: 'g_any', expr: blocking('validate') }]),
    ]);
    const warned = reportStatusOf(warnFailure, { values: {} }, {});
    expect(warned.rules.find((result) => result.ruleId === 'r_warn')?.status).toBe('FAIL');
    expect(gateItemsOf(gateOf(warned))[0]?.status).toBe('PASS');

    const blockFailure = schema([
      validate('r_block', FALSE),
      gate([{ itemId: 'g_any', expr: blocking('validate') }]),
    ]);
    expect(gateItemsOf(gateOf(reportStatusOf(blockFailure, { values: {} }, {})))[0]?.status).toBe(
      'FAIL',
    );

    // "Nothing blocks" is false when nothing was decided.
    const undecided = schema([
      validate('r_block', path('f_flag')),
      gate([{ itemId: 'g_any', expr: blocking('validate') }]),
    ]);
    expect(gateItemsOf(gateOf(reportStatusOf(undecided, { values: {} }, {})))[0]?.status).toBe(
      'FAIL',
    );
  });

  it('fails closed on a rule reference cycle', () => {
    const compiled = schema([gate([{ itemId: 'g_self', expr: rule('r_gate') }], { hard: true })]);
    const report = reportStatusOf(compiled, { values: {} }, {});
    expect(gateItemsOf(gateOf(report))[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });

  it('answers no_blocking about the gate that is asking rather than failing on itself', () => {
    // `no_blocking('gate')` inside a gate is the documented "is every block gate decided"
    // query. The asking gate is in progress; re-entering it would raise the cycle guard and
    // report `ENGINE_ERROR` for a legal document. It answers "nothing else is undecided".
    const compiled = schema([gate([{ itemId: 'g_gates', expr: blocking('gate') }])]);
    const report = reportStatusOf(compiled, { values: {} }, {});
    expect(gateItemsOf(gateOf(report))[0]?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
    expect(report.status).toBe('PASS');
  });

  it('fails closed on a kind that is not a rule kind', () => {
    const compiled = schema([gate([{ itemId: 'g_any', expr: blocking('validates') }])]);
    const report = reportStatusOf(compiled, { values: {} }, {});
    expect(gateItemsOf(gateOf(report))[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });
});

describe('screen reasons', () => {
  const screen = (expr: ExprNode): CompiledRule => ({
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'screen.check',
    expr,
  });

  it('carries the cause the engine recorded while deciding the screen', () => {
    const compiled = schema([
      screen({
        kind: 'call',
        op: 'lookup',
        args: [path('t_missing'), { kind: 'list', items: [path('f_secret')] }],
      }),
    ]);
    const report = reportStatusOf(compiled, { values: { f_secret: 'x' } }, {});
    expect(screenOf(report)).toEqual({
      outcome: 'UNKNOWN',
      reasons: [
        {
          code: 'STALE_DATA',
          messageKey: 'runtime.stale_data',
          params: { tableId: 't_missing', reason: 'missing_table' },
        },
      ],
    });
  });

  it('carries a refused read as the reason', () => {
    const compiled = schema([screen(path('f_secret'))]);
    const access: readonly { readonly fieldId: string; readonly access: FieldAccess }[] = [
      { fieldId: 'f_secret', access: 'masked' },
    ];
    const report = reportStatusOf(compiled, { values: { f_secret: 'x' }, access }, {});
    expect(screenOf(report)?.outcome).toBe('UNKNOWN');
    expect(screenOf(report)?.reasons).toEqual([
      { code: 'ACCESS_DENIED', messageKey: 'runtime.access_denied' },
    ]);
  });

  it('records the refusal its own read made after another rule read the field first', () => {
    // A refusal is reported once per field, so the same read later in the evaluation is a
    // cache hit with no diagnostic. The screen still has to state why it could not decide:
    // the denial belongs to the read, not to whichever rule happened to run first.
    const compiled = schema([
      validate('r_early', path('f_secret'), 'warn'),
      screen(path('f_secret')),
    ]);
    const access: readonly { readonly fieldId: string; readonly access: FieldAccess }[] = [
      { fieldId: 'f_secret', access: 'masked' },
    ];
    const report = reportStatusOf(compiled, { values: { f_secret: 'x' }, access }, {});
    expect(screenOf(report)?.outcome).toBe('UNKNOWN');
    expect(screenOf(report)?.reasons).toEqual([
      { code: 'ACCESS_DENIED', messageKey: 'runtime.access_denied' },
    ]);
  });

  it('states no reason for an outcome nothing went wrong in', () => {
    // A screen whose expression evaluated false has no cause to state beyond its own message.
    expect(screenOf(reportStatusOf(schema([screen(FALSE)]), { values: {} }, {}))).toEqual({
      outcome: 'SCREEN_FAIL',
      reasons: [],
    });
  });
});

describe('the read-only gate policy', () => {
  /** A gate whose item reads a masked field, so the engine records `ACCESS_DENIED`. */
  function gateOverMasked(options: {
    readonly hard?: boolean;
    readonly onReadOnlyError?: 'defer' | 'warn' | 'block';
  }): CompiledSchema {
    return schema([gate([{ itemId: 'g_secret', expr: path('f_secret') }], options)]);
  }

  const maskedInput: EvaluationInput = {
    values: { f_secret: 'x' },
    access: [{ fieldId: 'f_secret', access: 'masked' }],
  };

  it.each<{ readonly options: Parameters<typeof gateOverMasked>[0]; readonly status: Outcome }>([
    { options: {}, status: 'FAIL' },
    { options: { onReadOnlyError: 'block' }, status: 'FAIL' },
    { options: { onReadOnlyError: 'warn' }, status: 'PASS' },
    { options: { onReadOnlyError: 'defer' }, status: 'DEFERRED' },
    { options: { hard: true, onReadOnlyError: 'warn' }, status: 'FAIL' },
  ])('reports $options as $status', ({ options, status }) => {
    const report = reportStatusOf(gateOverMasked(options), maskedInput, {});
    expect(report.rules[0]?.status).toBe(status);
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ACCESS_DENIED');
  });

  it('applies its policy to its own read after another rule read the field first', () => {
    // The denial a gate's policy is about is the one its own read observed. An earlier rule
    // reading the same masked field makes the gate's read a cache hit, and the verdict must
    // not move because of which rule the author declared first.
    const cases: readonly {
      readonly options: Parameters<typeof gateOverMasked>[0];
      readonly status: Outcome;
    }[] = [
      { options: {}, status: 'FAIL' },
      { options: { onReadOnlyError: 'warn' }, status: 'PASS' },
      { options: { onReadOnlyError: 'defer' }, status: 'DEFERRED' },
    ];
    for (const { options, status } of cases) {
      const compiled = schema([
        validate('r_early', path('f_secret'), 'warn'),
        gate([{ itemId: 'g_secret', expr: path('f_secret') }], options),
      ]);
      const report = reportStatusOf(compiled, maskedInput, {});
      expect(report.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe(status);
    }
  });

  it('applies its policy to a refusal its own condition met', () => {
    // `ACCESS-6.1.2`/`ACCESS-6.1.3`: a read-only diagnostic on a non-hard gate fails the gate
    // unless its declared policy says otherwise. The condition decides whether the gate applies,
    // so it is one of the gate's own reads (`RULES-2.1.14`, `RULES-5.1.2`): a device that could
    // not read the field that switches the gate must not answer OPEN under the default `block`.
    const signed: ExprNode = {
      kind: 'compare',
      op: '==',
      args: [path('f_secret'), { kind: 'literal', domain: 'string', value: 'x' }],
    };
    const overCondition = (options: Parameters<typeof gateOverMasked>[0]): CompiledSchema =>
      schema([gate([{ itemId: 'g_ok', expr: TRUE }], { ...options, activeWhen: signed })]);

    const cases: readonly {
      readonly options: Parameters<typeof gateOverMasked>[0];
      readonly status: Outcome;
    }[] = [
      { options: {}, status: 'FAIL' },
      { options: { onReadOnlyError: 'block' }, status: 'FAIL' },
      { options: { onReadOnlyError: 'warn' }, status: 'PASS' },
      { options: { onReadOnlyError: 'defer' }, status: 'DEFERRED' },
    ];
    for (const { options, status } of cases) {
      const compiled = overCondition(options);
      const report = reportStatusOf(compiled, maskedInput, {});
      expect(report.rules[0]?.status).toBe(status);
      expect(report.diagnostics.map((entry) => entry.code)).toContain('ACCESS_DENIED');
      // The refusal is the gate's own, so it is what the gate commits to an approval.
      const denied = evaluateGate(compiled, maskedInput, {});
      expect(denied.hasGate && denied.outcome).toBe(
        status === 'FAIL' ? 'BLOCKED' : status === 'DEFERRED' ? 'DEFERRED' : 'OPEN',
      );
    }

    // Switching a gate off is not a refusal: an inactive gate reports the fact and passes.
    const off = reportStatusOf(
      schema([gate([{ itemId: 'g_ok', expr: TRUE }], { activeWhen: FALSE })]),
      maskedInput,
      {},
    );
    expect(gateOf(off)).toEqual({ active: false });
    expect(off.rules[0]?.status).toBe('PASS');
  });

  it('does not turn an item message payload refusal into the gate verdict', () => {
    // Message arguments are payload, just as they are on the rule itself: a masked value makes
    // the item's message unrenderable and is diagnosed, but the item's own expression still PASSes.
    const parameterised: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.blocked',
      expr: TRUE,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'g_ok',
            expr: TRUE,
            messageKey: 'gate.g_ok',
            params: { secret: path('f_secret') },
          },
        ],
      },
    };
    const report = reportStatusOf(schema([parameterised]), maskedInput, {});
    expect(report.rules[0]?.status).toBe('PASS');
    expect(gateItemsOf(gateOf(report))).toEqual([
      {
        itemId: 'g_ok',
        status: 'PASS',
        messageKey: 'gate.g_ok',
        paramsWithheld: true,
        fields: [{ fieldId: 'f_secret' }],
      },
    ]);
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ACCESS_DENIED');
  });

  it('never overrules a decided failure', () => {
    // `warn` governs what an undecided gate does; it cannot turn a real FAIL into a pass.
    const compiled = schema([
      gate(
        [
          { itemId: 'g_secret', expr: path('f_secret') },
          { itemId: 'g_flag', expr: path('f_flag') },
        ],
        { onReadOnlyError: 'warn' },
      ),
    ]);
    const report = reportStatusOf(
      compiled,
      { ...maskedInput, values: { f_secret: 'x', f_flag: false } },
      {},
    );
    expect(report.rules[0]?.status).toBe('FAIL');
  });
});

describe('evaluateGate', () => {
  const gateRule = gate([{ itemId: 'g_flag', expr: path('f_flag') }]);
  const compiled = schema([gateRule]);
  const input: EvaluationInput = { values: { f_flag: true } };

  function override(overrides: Partial<GateOverride> = {}): GateOverride {
    const report = evaluate(compiled, input, {});
    return {
      gateId: 'r_gate',
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(compiled, input, {}, report, 'r_gate'),
      ruleHash: report.rules[0]?.ruleHash ?? '',
      behaviorHash: report.behaviorHash,
      ...overrides,
    };
  }

  it('opens a passing gate and blocks a failing one', () => {
    const open = evaluateGate(compiled, { values: { f_flag: true } }, {});
    expect(open.hasGate && open.outcome).toBe('OPEN');
    const blocked = evaluateGate(compiled, { values: { f_flag: false } }, {});
    expect(blocked.hasGate && blocked.outcome).toBe('BLOCKED');
  });

  it('satisfies a blocked gate with an approved override and binds it into the report', () => {
    const blockedInput: EvaluationInput = { values: { f_flag: false } };
    const approved = override({
      inputHash: gateInputHash(
        compiled,
        blockedInput,
        {},
        evaluate(compiled, blockedInput, {}),
        'r_gate',
      ),
    });
    const result = evaluateGate(compiled, { values: { f_flag: false } }, {}, [approved]);
    expect(result.hasGate).toBe(true);
    if (!result.hasGate) return;
    expect(result.outcome).toBe('OVERRIDDEN');
    expect(result.overrides).toEqual({ accepted: [approved], refused: [] });
    expect(gateOf(result.report)?.overrides).toEqual([approved]);
    expect(result.report.rules[0]?.status).toBe('PASS');
    // The item keeps the status it earned, so the record still states what failed.
    expect(gateItemsOf(gateOf(result.report))[0]?.status).toBe('FAIL');
    expect(result.report.status).toBe('PASS');
  });

  it.each<{
    readonly name: string;
    readonly override: () => GateOverride;
    readonly reason: string;
  }>([
    { name: 'a hard gate', override: () => override(), reason: 'hard_gate' },
    {
      name: 'another input',
      override: () => override({ inputHash: 'a'.repeat(64) }),
      reason: 'stale',
    },
    {
      name: 'another gate',
      override: () => override({ gateId: 'r_other' }),
      reason: 'unknown_gate',
    },
  ])('refuses an override of $name', ({ override: make, reason }) => {
    const hard = schema([gate([{ itemId: 'g_flag', expr: path('f_flag') }], { hard: true })]);
    const target = reason === 'hard_gate' ? hard : compiled;
    const refused = make();
    const result = evaluateGate(target, { values: { f_flag: false } }, {}, [refused]);
    expect(result.overrides.accepted).toEqual([]);
    expect(result.overrides.refused).toEqual([{ override: refused, reason }]);
    // A refused override changes nothing: the gate is still blocked.
    expect(result.hasGate && result.outcome).toBe('BLOCKED');
  });

  it.each<{ readonly name: string; readonly patch: Partial<GateOverride> }>([
    { name: 'rule hash', patch: { ruleHash: 'b'.repeat(64) } },
    { name: 'behaviour hash', patch: { behaviorHash: 'c'.repeat(64) } },
  ])(
    'refuses an override whose $name is stale for the very input it was minted from',
    ({ patch }) => {
      // The record is the one the approval was recorded against, so `inputHash` matches and
      // cannot be the arm that refuses. Without a case shaped like this the `ruleHash` and
      // `behaviorHash` guards are unobservable: deleting either accepts an approval recorded
      // against a different artifact.
      const blockedInput: EvaluationInput = { values: { f_flag: false } };
      const blockedReport = evaluate(compiled, blockedInput, {});
      const approved: GateOverride = {
        ...override(),
        inputHash: gateInputHash(compiled, blockedInput, {}, blockedReport, 'r_gate'),
        ruleHash: blockedReport.rules[0]?.ruleHash ?? '',
        behaviorHash: blockedReport.behaviorHash,
      };
      const accepted = evaluateGate(compiled, blockedInput, {}, [approved]);
      expect(accepted.hasGate && accepted.outcome).toBe('OVERRIDDEN');

      const refused: GateOverride = { ...approved, ...patch };
      const result = evaluateGate(compiled, blockedInput, {}, [refused]);
      expect(result.overrides.accepted).toEqual([]);
      expect(result.overrides.refused).toEqual([{ override: refused, reason: 'stale' }]);
      expect(result.hasGate && result.outcome).toBe('BLOCKED');
    },
  );

  it('refuses every override of a schema that declares no gate', () => {
    const refused = override();
    const result = evaluateGate(schema([validate('r_amount', TRUE)]), input, {}, [refused]);
    expect(result.hasGate).toBe(false);
    expect(result.overrides).toEqual({
      accepted: [],
      refused: [{ override: refused, reason: 'no_gate' }],
    });
  });

  it('refuses an override of a record it cannot hash', () => {
    const unreadable: EvaluationInput = { values: { f_amount: 1.5 } };
    const readable: EvaluationInput = { values: { f_amount: '1.5' } };
    const refused = override({
      inputHash: gateInputHash(compiled, readable, {}, evaluate(compiled, readable, {}), 'r_gate'),
    });
    const result = evaluateGate(compiled, unreadable, {}, [refused]);
    expect(result.overrides.refused).toEqual([{ override: refused, reason: 'unreadable_input' }]);
  });
});

describe('an override crosses the host boundary like any other input', () => {
  const gateRule = gate([{ itemId: 'g_flag', expr: path('f_flag') }]);
  const compiled = schema([gateRule]);
  const blocked: EvaluationInput = { values: { f_flag: false } };

  /** A well-formed approval of the blocked record, so a test can spoil one member. */
  function approval(): GateOverride {
    const report = evaluate(compiled, blocked, {});
    return {
      gateId: 'r_gate',
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(compiled, blocked, {}, report, 'r_gate'),
      ruleHash: report.rules[0]?.ruleHash ?? '',
      behaviorHash: report.behaviorHash,
    };
  }

  function spoil(extra: Record<string, unknown>): unknown {
    return { ...approval(), ...extra };
  }

  it.each<{ readonly name: string; readonly value: unknown; readonly detail: string }>([
    {
      name: 'an undeclared member',
      value: spoil({ approvedBy: 'operator_17' }),
      detail: 'undeclared member "approvedBy"',
    },
    {
      name: 'an actor that is not text',
      value: spoil({ actor: 42 }),
      detail: 'actor must be text',
    },
    { name: 'an empty actor', value: spoil({ actor: '' }), detail: 'actor must not be empty' },
    {
      name: 'a lower-case reason code',
      value: spoil({ reasonCode: 'review_approval' }),
      detail: 'reasonCode must be an upper-case code',
    },
    {
      name: 'a hash that is not a digest',
      value: spoil({ inputHash: 'abc' }),
      detail: 'inputHash must be a lower-case SHA-256 digest',
    },
    {
      name: 'an approval-state member',
      value: spoil({ status: 'APPROVED' }),
      detail: 'undeclared member "status"',
    },
    {
      name: 'an unpaired surrogate in the actor',
      value: spoil({ actor: 'operator_\ud800' }),
      detail: 'unpaired surrogate',
    },
  ])('refuses $name as a malformed record instead of throwing', ({ value, detail }) => {
    const result = evaluateGate(compiled, blocked, {}, [value]);
    // A host may hand over whatever its approval step stored, so a malformed record is a
    // refusal with a reason, never an exception out of the gate call.
    expect(result.hasGate && result.outcome).toBe('BLOCKED');
    expect(result.overrides.accepted).toEqual([]);
    expect(result.overrides.refused).toHaveLength(1);
    const [refusal] = result.overrides.refused;
    expect(refusal?.reason).toBe('malformed');
    expect(refusal?.override).toBe(value);
    expect(refusal?.detail).toContain(detail);
  });

  it('names the member and the reason a malformed record broke', () => {
    // A refusal that only says "malformed" leaves the operator no way to repair the record the
    // credit decision was recorded against, so the malformed arm carries the wire door's two
    // facts: the member (as a path) and the plain-language reason.
    const lowerValue = spoil({ reasonCode: 'manager' });
    const lower = evaluateGate(compiled, blocked, {}, [lowerValue]);
    expect(lower.overrides.refused).toEqual([
      {
        override: lowerValue,
        reason: 'malformed',
        path: '$.overrides[0].reasonCode',
        detail: 'reasonCode must be an upper-case code',
      },
    ]);

    const missing: Record<string, unknown> = { ...approval() };
    delete missing['reasonCode'];
    const omitted = evaluateGate(compiled, blocked, {}, [missing]);
    expect(omitted.overrides.refused).toHaveLength(1);
    const [omittedRefusal] = omitted.overrides.refused;
    expect(omittedRefusal).toMatchObject({
      reason: 'malformed',
      path: '$.overrides[0]',
      detail: 'missing required member "reasonCode"',
    });
  });

  it('records its own frozen copy, so a later write to the caller’s object changes nothing', () => {
    const caller = approval();
    const result = evaluateGate(compiled, blocked, {}, [caller]);
    expect(result.hasGate && result.outcome).toBe('OVERRIDDEN');
    const [accepted] = result.overrides.accepted;
    expect(accepted).not.toBe(caller);
    expect(Object.isFrozen(accepted)).toBe(true);
    expect(gateOf(result.report)?.overrides?.[0]).toBe(accepted);

    // The caller still owns its object and may keep writing to it; the sealed report is the
    // engine's own record of what was accepted.
    expect(Reflect.set(caller, 'actor', 'operator_99')).toBe(true);
    expect(gateOf(result.report)?.overrides?.[0]?.actor).toBe('operator_17');

    // The report itself is sealed: a write that would rewrite a hashed fact is refused.
    expect(Object.isFrozen(result.report)).toBe(true);
    expect(Object.isFrozen(gateOf(result.report))).toBe(true);
    expect(Object.isFrozen(gateOf(result.report)?.overrides)).toBe(true);
    expect(Object.isFrozen(result.report.rules)).toBe(true);
    expect(Reflect.set(result.report, 'status', 'FAIL')).toBe(false);
    expect(Reflect.set(gateOf(result.report) ?? {}, 'items', [])).toBe(false);
    expect(result.report.status).toBe('PASS');
  });

  it('refuses an approval for a gate its own condition switched off', () => {
    const switchable = schema([
      gate([{ itemId: 'g_flag', expr: TRUE }], { activeWhen: path('f_flag') }),
    ]);
    // Minted while the gate was in force: the approval binds the verdict it replaced.
    const activeInput: EvaluationInput = { values: { f_flag: true } };
    const activeReport = evaluate(switchable, activeInput, {});
    const activeApproval: GateOverride = {
      gateId: 'r_gate',
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(switchable, activeInput, {}, activeReport, 'r_gate'),
      ruleHash: activeReport.rules[0]?.ruleHash ?? '',
      behaviorHash: activeReport.behaviorHash,
    };
    // The same artifact with its condition false: the gate decided nothing at all.
    const inactiveInput: EvaluationInput = { values: { f_flag: false } };
    const inactiveReport = evaluate(switchable, inactiveInput, {});
    expect(inactiveReport.gates?.['r_gate']).toEqual({ active: false });
    // Minted from the inactive report's *own* hash, so nothing but the gate's own switch stands
    // between it and acceptance. This is the audit evidence the check exists to prevent.
    const selfApproval: GateOverride = {
      ...activeApproval,
      inputHash: gateInputHash(switchable, inactiveInput, {}, inactiveReport, 'r_gate'),
    };

    const result = evaluateGate(switchable, inactiveInput, {}, [selfApproval]);
    // The acceptance list must not record a human approving a gate the artifact switched off.
    expect(result.overrides).toEqual({
      accepted: [],
      refused: [{ override: selfApproval, reason: 'inactive_gate' }],
    });
    expect(result.hasGate && result.outcome).not.toBe('OVERRIDDEN');
    // An inactive gate answers `PASS`, so the gate surface keeps the verdict it already had.
    expect(result.hasGate && result.outcome).toBe('OPEN');

    // An approval minted while the gate was in force is refused the same way: an inactive gate
    // has no decision an approval could be stale against, so the reason is checked before the
    // hash.
    const replayed = evaluateGate(switchable, inactiveInput, {}, [activeApproval]);
    expect(replayed.overrides).toEqual({
      accepted: [],
      refused: [{ override: activeApproval, reason: 'inactive_gate' }],
    });
    expect(replayed.hasGate && replayed.outcome).toBe('OPEN');
  });
});

describe('an accepted override waives only the decision it was approved for', () => {
  /** A masked field, so a gate item reading it records a refusal. */
  const masked: EvaluationInput = {
    values: { f_secret: 'x', f_flag: false, f_amount: '5' },
    access: [{ fieldId: 'f_secret', access: 'masked' }],
  };

  function approvalFor(target: CompiledSchema, record: EvaluationInput): GateOverride {
    const report = evaluate(target, record, {});
    const result = report.rules.find((entry) => entry.ruleId === 'r_gate');
    return {
      gateId: 'r_gate',
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(target, record, {}, report, 'r_gate'),
      ruleHash: result?.ruleHash ?? '',
      behaviorHash: report.behaviorHash,
    };
  }

  it('turns the gate pass when its only cause is the refusal it waives', () => {
    const compiled = schema([gate([{ itemId: 'g_secret', expr: path('f_secret') }])]);
    const result = evaluateGate(compiled, masked, {}, [approvalFor(compiled, masked)]);
    expect(result.hasGate && result.outcome).toBe('OVERRIDDEN');
    expect(result.report.rules[0]?.status).toBe('PASS');
    expect(result.report.status).toBe('PASS');
    // The refusal stays in the report as evidence of what the approval waived.
    expect(result.report.diagnostics.map((entry) => entry.code)).toEqual(['ACCESS_DENIED']);
  });

  it('stays blocking when an unrelated block diagnostic remains', () => {
    // The gate also asks a table the store does not hold: the approval waives the gate's
    // decision, not the fact that the record could not be checked against the table.
    const compiled = schema([
      gate([
        { itemId: 'g_secret', expr: path('f_secret') },
        {
          itemId: 'g_table',
          expr: {
            kind: 'call',
            op: 'lookup',
            args: [path('t_missing'), { kind: 'list', items: [path('f_amount')] }],
          },
        },
      ]),
    ]);
    const result = evaluateGate(compiled, masked, {}, [approvalFor(compiled, masked)]);
    expect(result.hasGate && result.outcome).toBe('OVERRIDDEN');
    expect(result.report.rules[0]?.status).toBe('PASS');
    expect(result.report.status).toBe('UNKNOWN');
    expect(result.report.diagnostics.map((entry) => entry.code)).toContain('STALE_DATA');
  });

  it('reports a second gate and refuses to pick one when the schema names no primary', () => {
    // Two gates are two sections, never one section and a silent second. With no primary the
    // stateless call cannot choose one without falling back to declaration order, so it says
    // there is no gate to decide rather than deciding the wrong one.
    const second: CompiledRule = {
      ruleId: 'r_gate_second',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.blocked',
      expr: TRUE,
      gate: {
        hard: false,
        items: [{ itemId: 'g_flag', expr: path('f_flag'), messageKey: 'gate.flag' }],
      },
    };
    const compiled = schema([gate([{ itemId: 'g_flag', expr: path('f_flag') }]), second]);
    const input: EvaluationInput = { values: { f_flag: false } };
    const report = evaluate(compiled, input, {});
    expect(Object.keys(report.gates ?? {})).toEqual(['r_gate', 'r_gate_second']);
    expect(report.primaryGateId).toBeUndefined();
    expect(report.status).toBe('FAIL');

    const result = evaluateGate(compiled, input, {}, [approvalFor(compiled, input)]);
    expect(result.hasGate).toBe(false);
    expect(result.overrides.accepted).toEqual([]);
    expect(result.overrides.refused).toEqual([
      { override: approvalFor(compiled, input), reason: 'no_gate' },
    ]);
  });
});

describe('explain', () => {
  it('traces each rule read, dependency, lookups and diagnostics', () => {
    const compiled = schema([
      validate('r_amount', {
        kind: 'compare',
        op: '>',
        args: [path('f_amount'), { kind: 'literal', domain: 'decimal', value: '0' }],
      }),
      gate([{ itemId: 'g_amount', expr: rule('r_amount') }], { hard: true }),
    ]);
    const explained = explain(compiled, { values: { f_amount: '5' } }, {});
    const gateExplanation = explained.rules.find((entry) => entry.ruleId === 'r_gate');
    // The gate item names a rule, not a path, so the dependency is stated as a rule edge.
    expect(gateExplanation?.dependsOnRules).toEqual(['r_amount']);
    expect(gateExplanation?.reads).toEqual([]);
    const amount = explained.rules.find((entry) => entry.ruleId === 'r_amount');
    expect(amount?.reads).toEqual([{ fieldId: 'f_amount' }]);
    expect(amount?.status).toBe('PASS');
    expect(amount?.lookups).toEqual([]);
    expect(explained.reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalizeRestricted(explained)).not.toBe('');
  });

  it('attributes a resolved lookup to the rule that resolved it', () => {
    const table = {
      tableId: 't_price',
      tableVersion: 3,
      binding: 'behavior' as const,
      kind: 'lookup' as const,
      hitPolicy: 'UNIQUE' as const,
      columns: [
        { columnId: 'region', primitive: 'string' as const, role: 'key' as const },
        { columnId: 'band', primitive: 'integer' as const, role: 'output' as const },
      ],
      rows: [{ rowId: 'row_north', key: ['north'], output: { band: 4 } }],
    };
    const compiled = schema([
      {
        ruleId: 'r_lookup',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'validate.lookup',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            {
              kind: 'call',
              op: 'lookup',
              args: [path('t_price'), { kind: 'list', items: [path('f_secret')] }],
            },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
      validate('r_other', TRUE),
    ]);
    const explained = explain(
      compiled,
      { values: { f_secret: 'north' } },
      { lookup: new MemoryLookupStore([table]) },
    );
    const resolved = explained.rules.find((entry) => entry.ruleId === 'r_lookup');
    expect(resolved?.lookups).toHaveLength(1);
    const [provenance] = resolved?.lookups ?? [];
    if (provenance === undefined || !('tableVersion' in provenance)) {
      throw new Error('the resolved lookup recorded no resolved-table provenance');
    }
    expect(provenance.tableId).toBe('t_price');
    expect(provenance.tableVersion).toBe(3);
    expect(provenance.hit).toBe(true);
    expect(provenance.matchedRowId).toBe('row_north');
    // The canonical query key travels with the hit, so the decision can be reproduced.
    expect(provenance.key).toEqual(['north']);
    expect(provenance.tableSha256).toMatch(/^[0-9a-f]{64}$/);
    // A rule that resolved nothing carries nothing, so the attribution is not a report-wide list.
    expect(explained.rules.find((entry) => entry.ruleId === 'r_other')?.lookups).toEqual([]);
  });

  it('reports the cause when a lookup table is missing', () => {
    const compiled = schema([
      validate('r_a', {
        kind: 'call',
        op: 'lookup',
        args: [path('t_a'), { kind: 'list', items: [path('f_secret')] }],
      }),
    ]);
    const explained = explain(compiled, { values: { f_secret: 'x' } }, {});
    // No store is installed, so the table is missing and the rule reports the cause it hit.
    const entry = explained.rules.find((result) => result.ruleId === 'r_a');
    expect(entry?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['STALE_DATA']);
    // A table that could not resolve is still bindable provenance: it states which table and
    // why, because a later gate hash must be able to bind a missing table too.
    expect(explained.lookups).toEqual([{ tableId: 't_a', reason: 'missing_table' }]);
  });
});

describe('the screen fold', () => {
  // The five states and the precedence that merges them, `[RULES-2.1.3]`. `refer` is a
  // condition, not a decision: it either holds (`SCREEN_REFER`), is undecided (contributing its
  // own state), or does not hold (contributing nothing), and the highest-ranked state wins.
  it.each<{
    readonly base: Outcome;
    readonly refer: Outcome;
    readonly screen: ScreenOutcome;
    readonly status: Outcome;
  }>([
    { base: 'PASS', refer: 'FAIL', screen: 'SCREEN_PASS', status: 'PASS' },
    { base: 'FAIL', refer: 'FAIL', screen: 'SCREEN_FAIL', status: 'FAIL' },
    { base: 'PASS', refer: 'PASS', screen: 'SCREEN_REFER', status: 'FAIL' },
    { base: 'FAIL', refer: 'PASS', screen: 'SCREEN_FAIL', status: 'FAIL' },
    { base: 'UNKNOWN', refer: 'FAIL', screen: 'UNKNOWN', status: 'UNKNOWN' },
    { base: 'UNKNOWN', refer: 'PASS', screen: 'UNKNOWN', status: 'UNKNOWN' },
    { base: 'PASS', refer: 'UNKNOWN', screen: 'UNKNOWN', status: 'UNKNOWN' },
    { base: 'UNKNOWN', refer: 'DEFERRED', screen: 'UNKNOWN', status: 'UNKNOWN' },
    { base: 'DEFERRED', refer: 'UNKNOWN', screen: 'UNKNOWN', status: 'UNKNOWN' },
    { base: 'FAIL', refer: 'DEFERRED', screen: 'DEFERRED', status: 'DEFERRED' },
    { base: 'DEFERRED', refer: 'PASS', screen: 'DEFERRED', status: 'DEFERRED' },
    { base: 'DEFERRED', refer: 'FAIL', screen: 'DEFERRED', status: 'DEFERRED' },
  ])('folds base $base with refer $refer to $screen', ({ base, refer, screen, status }) => {
    expect(foldScreen(base, refer)).toBe(screen);
    // The rule status the outcome reports: a referral is a decision, so it is not a pass.
    expect(screenStatus(foldScreen(base, refer))).toBe(status);
  });

  it('never promotes a deferred screen, which is decided before the fold runs', () => {
    const deferred = evaluate(
      schema([
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          evaluateOn: 'server',
          messageKey: 'screen.check',
          expr: TRUE,
        },
      ]),
      { values: {} },
      {},
    );
    expect(deferred.screens?.['r_screen']).toEqual({ outcome: 'DEFERRED', reasons: [] });
    expect(deferred.rules[0]?.status).toBe('DEFERRED');
  });
});

describe('a gate switched by its own condition', () => {
  const switchable = (activeWhen?: ExprNode): CompiledRule =>
    gate(
      [{ itemId: 'g_flag', expr: path('f_flag') }],
      activeWhen === undefined ? {} : { activeWhen },
    );

  it.each<{
    readonly name: string;
    readonly activeWhen?: ExprNode;
    readonly values: Readonly<Record<string, unknown>>;
    readonly status: Outcome;
    readonly items: number;
  }>([
    { name: 'no condition at all', values: { f_flag: false }, status: 'FAIL', items: 1 },
    {
      name: 'a condition that holds',
      activeWhen: TRUE,
      values: { f_flag: false },
      status: 'FAIL',
      items: 1,
    },
    {
      name: 'a condition that decides false',
      activeWhen: FALSE,
      values: { f_flag: false },
      status: 'PASS',
      items: 0,
    },
    {
      name: 'a condition reading a true value',
      activeWhen: path('f_flag'),
      values: { f_flag: true },
      status: 'PASS',
      items: 1,
    },
    {
      name: 'a condition reading a false value',
      activeWhen: path('f_flag'),
      values: { f_flag: false },
      status: 'PASS',
      items: 0,
    },
    {
      // The field is declared and absent, so the condition is UNKNOWN: only a definite false
      // switches the gate off, because an inactive gate's PASS is the permissive direction.
      name: 'a condition that cannot be decided',
      activeWhen: path('f_amount'),
      values: {},
      status: 'UNKNOWN',
      items: 1,
    },
  ])('turns the gate off only for $name', ({ activeWhen, values, status, items }) => {
    const report = reportStatusOf(schema([switchable(activeWhen)]), { values }, {});
    expect(gateItemsOf(gateOf(report))).toHaveLength(items);
    expect(report.rules[0]?.status).toBe(status);
    if (items > 0) return;
    // An inactive gate states the fact and no verdict, and adds no diagnostic of its own.
    expect(gateOf(report)).toEqual({ active: false });
    expect(report.diagnostics).toEqual([]);
  });

  it('answers rule_ok with PASS, so a gate folding it opens', () => {
    const observer = gateNamed('r_observer', [{ itemId: 'g_gate', expr: rule('r_gate') }]);
    const compiled = schema([switchable(FALSE), observer], { primaryGateId: 'r_observer' });
    const report = evaluate(compiled, { values: { f_flag: false } }, {});
    expect(gateItemsOf(report.gates?.['r_observer'])[0]?.status).toBe('PASS');
    expect(report.gates?.['r_gate']).toEqual({ active: false });
    expect(report.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
    // The host-visible consequence: a caller that decides an inactive primary sees it open
    // rather than a gate with no section or an execution error because it reported no items.
    const decided = evaluateGate(schema([switchable(FALSE)]), { values: { f_flag: false } }, {});
    expect(decided.hasGate && decided.outcome).toBe('OPEN');
  });

  it('keeps the gate in force when its condition is deferred, not false', () => {
    // `RULES-2.1.14`: only a decided `false` switches a gate off, so a condition this device
    // could not decide leaves it in force. A deferred condition is reachable from a document: a
    // client gate switched by a server-only check folds that check's `DEFERRED`. Treating it as
    // "not true" would switch the gate off without the author's decision, and an inactive gate
    // answers PASS.
    const serverCheck: CompiledRule = {
      ruleId: 'r_srv',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.srv',
      expr: path('f_flag'),
    };
    const compiled = schema([
      serverCheck,
      gate([{ itemId: 'g_flag', expr: path('f_flag') }], { activeWhen: rule('r_srv') }),
    ]);
    const report = reportStatusOf(compiled, { values: { f_flag: false } }, {});
    expect(report.rules.find((result) => result.ruleId === 'r_srv')?.status).toBe('DEFERRED');
    // In force: the gate reported its item, and its entry carries no `active` member.
    expect(gateItemsOf(gateOf(report)).map((item) => item.status)).toEqual(['FAIL']);
    expect(gateOf(report)).not.toHaveProperty('active');
    expect(report.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('FAIL');
    const result = evaluateGate(compiled, { values: { f_flag: false } }, {});
    expect(result.hasGate && result.outcome).toBe('BLOCKED');
  });

  it('counts its condition among the reads the gate performed', () => {
    // A reactive host recomputes the gate when a field its condition reads changes, so the
    // condition is one of the rule's expression slots.
    const compiled = schema([
      gate([{ itemId: 'g_flag', expr: path('f_flag') }], { activeWhen: path('f_amount') }),
    ]);
    const entry = explain(compiled, { values: {} }, {}).rules.find(
      (result) => result.ruleId === 'r_gate',
    );
    const read = (entry?.reads ?? []).map((ref) => ref.fieldId);
    expect(read).toEqual(expect.arrayContaining(['f_amount', 'f_flag']));
  });

  it('judges nothing the gate declares, while still stating what it depends on', () => {
    // Nothing the switched-off gate would have judged is read, so a refusal it would have met
    // never happens: the gate is not in force, not failing quietly. Its result still states the
    // dependency set every rule result states, because the condition it read is what turns the
    // gate back on and a consumer that recomputes from those fields must revisit it.
    const compiled = schema([
      gate([{ itemId: 'g_secret', expr: path('f_secret') }], { activeWhen: FALSE }),
    ]);
    const masked: readonly { readonly fieldId: string; readonly access: FieldAccess }[] = [
      { fieldId: 'f_secret', access: 'masked' },
    ];
    const report = evaluate(compiled, { values: { f_secret: 'x' }, access: masked }, {});
    expect(report.diagnostics).toEqual([]);
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'f_secret' }]);
    // The condition's own read is part of that set, so a gate switched by a field names it.
    const switched = schema([
      gate([{ itemId: 'g_flag', expr: path('f_flag') }], { activeWhen: path('f_amount') }),
    ]);
    const off = evaluate(switched, { values: {} }, {});
    expect(off.rules[0]?.fields).toEqual([{ fieldId: 'f_amount' }, { fieldId: 'f_flag' }]);
  });
});

describe('an override naming a gate that is not the primary', () => {
  const first = gateNamed('r_first', [{ itemId: 'g_flag', expr: path('f_flag') }]);
  const second = gateNamed('r_second', [{ itemId: 'g_secret', expr: path('f_secret') }]);
  const compiled = schema([first, second], { primaryGateId: 'r_first' });
  const input: EvaluationInput = { values: { f_flag: false, f_secret: 'x' } };

  /** An approval of the second gate, decided against that gate's own hashes. */
  function approvalFor(report: EvaluationReport, gateId: string): GateOverride {
    const result = report.rules.find((entry) => entry.ruleId === gateId);
    return {
      gateId,
      actor: 'operator_17',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(compiled, input, {}, report, gateId),
      ruleHash: result?.ruleHash ?? '',
      behaviorHash: report.behaviorHash,
    };
  }

  it('is decided against that gate, and the primary keeps its own verdict', () => {
    const report = evaluate(compiled, input, {});
    const approval = approvalFor(report, 'r_second');
    const result = evaluateGate(compiled, input, {}, [approval]);
    expect(result.hasGate).toBe(true);
    if (!result.hasGate) return;
    // The call decides the primary, which is still blocked by its own item.
    expect(result.gateId).toBe('r_first');
    expect(result.outcome).toBe('BLOCKED');
    expect(result.overrides).toEqual({ accepted: [approval], refused: [] });
    // The gate the override named is the one it satisfied, and the report states who waived it.
    expect(result.report.rules.find((entry) => entry.ruleId === 'r_second')?.status).toBe('PASS');
    expect(result.report.gates?.['r_second']?.overrides).toEqual([approval]);
    expect(result.report.gates?.['r_first']).not.toHaveProperty('overrides');
  });

  it('is refused stale once one of that gate’s own inputs moves', () => {
    const report = evaluate(compiled, input, {});
    const approval = approvalFor(report, 'r_second');
    const moved: EvaluationInput = { values: { f_flag: false, f_secret: 'y' } };
    const result = evaluateGate(compiled, moved, {}, [approval]);
    expect(result.overrides).toEqual({
      accepted: [],
      refused: [{ override: approval, reason: 'stale' }],
    });
    expect(result.hasGate && result.outcome).toBe('BLOCKED');
  });

  it('weighs a batch of one approval per gate, whatever order the host lists them in', () => {
    // A review session approves several gates at once. Each approval belongs to the gate it
    // names, so neither decides the other's verdict and the order the host listed them in
    // cannot move the report: every waiver is accumulated before the final status is computed.
    const report = evaluate(compiled, input, {});
    const firstApproval = approvalFor(report, 'r_first');
    const secondApproval = approvalFor(report, 'r_second');
    const forward = evaluateGate(compiled, input, {}, [firstApproval, secondApproval]);
    const backward = evaluateGate(compiled, input, {}, [secondApproval, firstApproval]);
    expect(forward.overrides).toEqual({ accepted: [firstApproval, secondApproval], refused: [] });
    expect(backward.overrides).toEqual({ accepted: [firstApproval, secondApproval], refused: [] });
    // Each gate states the approval it was satisfied by, and the primary reports the waiver.
    expect(forward.report.gates?.['r_first']?.overrides).toEqual([firstApproval]);
    expect(forward.report.gates?.['r_second']?.overrides).toEqual([secondApproval]);
    expect(forward.hasGate && forward.outcome).toBe('OVERRIDDEN');
    expect(forward.report.reportHash).toBe(backward.report.reportHash);
  });

  it('keeps every accepted gate’s waiver in the final report status', () => {
    // Both gates are undecided: the first reads an absent boolean, the second a masked one. Each
    // approval waives its own gate's UNDETERMINED (and the second's ACCESS_DENIED), so once both
    // are accepted no block diagnostic remains. Applying the second waiver must not resurrect the
    // first gate's diagnostic from the report's retained evidence stream.
    const maskedInput: EvaluationInput = {
      values: { f_secret: 'x' },
      access: [{ fieldId: 'f_secret', access: 'masked' }],
    };
    const before = evaluate(compiled, maskedInput, {});
    const approvalAt = (gateId: string): GateOverride => {
      const result = before.rules.find((entry) => entry.ruleId === gateId);
      return {
        gateId,
        actor: 'operator_17',
        reasonCode: 'REVIEW_APPROVAL',
        inputHash: gateInputHash(compiled, maskedInput, {}, before, gateId),
        ruleHash: result?.ruleHash ?? '',
        behaviorHash: before.behaviorHash,
      };
    };
    const result = evaluateGate(compiled, maskedInput, {}, [
      approvalAt('r_first'),
      approvalAt('r_second'),
    ]);
    expect(result.overrides.refused).toEqual([]);
    expect(result.overrides.accepted).toHaveLength(2);
    expect(result.report.status).toBe('PASS');
  });

  it('is refused for a gate the artifact does not declare, without throwing', () => {
    const report = evaluate(compiled, input, {});
    const approval = { ...approvalFor(report, 'r_second'), gateId: 'r_absent' };
    expect(() => evaluateGate(compiled, input, {}, [approval])).not.toThrow();
    expect(evaluateGate(compiled, input, {}, [approval]).overrides).toEqual({
      accepted: [],
      refused: [{ override: approval, reason: 'unknown_gate' }],
    });
  });

  it('stays accepted when the primary is re-designated', () => {
    // Re-designating the primary is a presentation choice the root scalar states, so it moves
    // the report's primary and nothing an approval was recorded against.
    const report = evaluate(compiled, input, {});
    const approval = approvalFor(report, 'r_second');
    const reDesignated = schema([first, second], { primaryGateId: 'r_second' });
    const reReport = evaluate(reDesignated, input, {});
    expect(reReport.primaryGateId).toBe('r_second');
    expect(canonicalizeRestricted(reReport.gates)).toBe(canonicalizeRestricted(report.gates));

    const result = evaluateGate(reDesignated, input, {}, [approval]);
    expect(result.overrides).toEqual({ accepted: [approval], refused: [] });
    expect(result.hasGate && result.outcome).toBe('OVERRIDDEN');
    expect(result.report.primaryGateId).toBe('r_second');
  });
});
