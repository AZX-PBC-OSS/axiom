import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  evaluatePresentation,
  exportSubmission,
  explain,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  FieldRef,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Non-amplification, `[ACCESS-7.1.2]` and `[ACCESS-7.1.6]`.
 *
 * The client is untrusted, so access state is consistency rather than confidentiality: the
 * engine cannot detect a host that sent too much. What it can prove is the half it owns — a
 * value it was given and its access answer withholds never appears in anything it emits, on
 * any surface, in any diagnostic argument. Each withheld state carries its own sentinel so a
 * surface that spells one of them fails by name.
 */

const SENTINELS = {
  hidden: 'MARKER-hidden-7c1f',
  masked: 'MARKER-masked-3a2e',
  writeOnly: 'MARKER-write-only-9d4b',
  redacted: 'MARKER-redacted-5e8a',
} as const;

const VALUES = {
  f_hidden: SENTINELS.hidden,
  f_masked: SENTINELS.masked,
  f_write_only: SENTINELS.writeOnly,
  f_redacted: SENTINELS.redacted,
  f_visible: 'on-screen',
};

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
  { fieldId: 'f_masked', primitive: 'string', control: 'text' },
  { fieldId: 'f_write_only', primitive: 'string', control: 'text' },
  { fieldId: 'f_redacted', primitive: 'string', control: 'text' },
  { fieldId: 'f_visible', primitive: 'string', control: 'text' },
  // No overlay rule names it, so the fail-closed default answers `read_only`: a value this
  // device may read and deliver, which must keep any computed result.
  { fieldId: 'f_read_only', primitive: 'string', control: 'text' },
];

const OVERLAY: AccessOverlay = {
  accessVersion: 4,
  defaultAccess: 'read_only',
  rules: [
    { kind: 'exact', match: 'f_hidden', access: 'hidden' },
    { kind: 'exact', match: 'f_masked', access: 'masked' },
    { kind: 'exact', match: 'f_write_only', access: 'write_only' },
    { kind: 'exact', match: 'f_redacted', access: 'read_write' },
    { kind: 'exact', match: 'f_visible', access: 'read_write' },
  ],
};

const path = (fieldId: string): ExprNode => ({ kind: 'path', path: fieldId });

/**
 * One rule that reads every withheld value in its expression and again in its message
 * arguments, so a leak has two chances to be emitted: a diagnostic's params, and a rule
 * result's params.
 */
const WITHHELD_READER: CompiledRule = {
  ruleId: 'r_withheld_reader',
  kind: 'validate',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.withheld',
  expr: {
    kind: 'and',
    args: [
      { kind: 'compare', op: '==', args: [path('f_hidden'), path('f_masked')] },
      { kind: 'compare', op: '==', args: [path('f_write_only'), path('f_redacted')] },
    ],
  },
  params: {
    hidden: path('f_hidden'),
    masked: path('f_masked'),
    writeOnly: path('f_write_only'),
    redacted: path('f_redacted'),
  },
};

/**
 * A layout whose chrome reads every withheld value: a callout condition and a summary-card
 * readout, the presentation channel's two ways to reach a value.
 */
const LAYOUT = [
  {
    kind: 'callout' as const,
    tone: 'warning' as const,
    textKey: 'layout.hint',
    visibleWhen: path('f_masked'),
  },
  {
    kind: 'summary_card' as const,
    titleKey: 'layout.summary',
    readouts: [
      { labelKey: 'layout.hidden', value: path('f_hidden') },
      { labelKey: 'layout.masked', value: path('f_masked') },
      { labelKey: 'layout.write_only', value: path('f_write_only') },
      { labelKey: 'layout.redacted', value: path('f_redacted') },
    ],
  },
];

function schema(): CompiledSchema {
  return {
    schemaId: 'no_disclosure',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [WITHHELD_READER],
    layout: LAYOUT,
  };
}

/** The record a host should never have sent, with one sentinel per withheld state. */
const INPUT = {
  values: VALUES,
  overlay: OVERLAY,
  redacted: [{ fieldId: 'f_redacted' }],
};

function expectNoSentinel(surface: string, text: string): void {
  for (const [state, sentinel] of Object.entries(SENTINELS)) {
    expect(text, `${surface} spells the ${state} value`).not.toContain(sentinel);
  }
}

/** Every string a diagnostic carries, including every message argument. */
function diagnosticText(report: EvaluationReport): string {
  return JSON.stringify(report.diagnostics ?? []);
}

describe('non-amplification of a withheld value', () => {
  it('never spells a hidden, masked, write-only or redacted value in the canonical report', () => {
    const report = evaluate(schema(), INPUT, {});
    expectNoSentinel('report', canonicalizeRestricted(report));
    expect(report.rules).toHaveLength(1);
    // The rule could not answer from any of the four values, so its arguments are absent.
    expect(report.rules[0]?.params).toBeUndefined();
  });

  it('never spells one in the derivation explain() returns', () => {
    const explanation = explain(schema(), INPUT, {});
    expectNoSentinel('explain', JSON.stringify(explanation));
    expect(explanation.rules.map((rule) => rule.ruleId)).toEqual(['r_withheld_reader']);
  });

  it('never spells one in a diagnostic argument', () => {
    const report = evaluate(schema(), INPUT, {});
    expect(report.diagnostics?.length ?? 0).toBeGreaterThan(0);
    expectNoSentinel('diagnostics', diagnosticText(report));
    for (const diagnostic of report.diagnostics ?? []) {
      for (const parameter of Object.values(diagnostic.params ?? {})) {
        for (const sentinel of Object.values(SENTINELS)) {
          expect(parameter).not.toBe(sentinel);
        }
      }
    }
  });

  it('never spells one in the presentation channel', () => {
    const view = evaluatePresentation(schema(), INPUT);
    expectNoSentinel('presentation', canonicalizeRestricted(view));
    // Chrome fails visible and states no readout it could not decide.
    expect(view[0]?.visible).toBe(true);
    const card = view[1];
    if (card?.kind !== 'summary_card') throw new Error('the layout has no summary card');
    expect(card.readouts?.map((readout) => readout.value)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('never spells one in the submission projection', () => {
    const submission = exportSubmission(schema(), INPUT, {});
    expectNoSentinel('submission', canonicalizeRestricted(submission));
    expect(submission).toEqual({ f_visible: 'on-screen' });
  });

  it('never spells one in the derived form state', () => {
    const state = describeFormState(schema(), INPUT);
    expectNoSentinel('state', JSON.stringify(state));
    const reasons = new Map(
      state.fields.map((field) => [
        field.fieldId,
        field.value.kind === 'withheld' ? field.value.reason : field.value.kind,
      ]),
    );
    expect(reasons.get('f_hidden')).toBe('hidden');
    expect(reasons.get('f_masked')).toBe('masked');
    expect(reasons.get('f_write_only')).toBe('write_only');
    expect(reasons.get('f_redacted')).toBe('redacted');
    expect(reasons.get('f_visible')).toBe('value');
  });
});

const COMPUTED_SENTINELS = {
  masked: 'MARKER-computed-masked-2b7d',
  hidden: 'MARKER-computed-hidden-4c9e',
  writeOnly: 'MARKER-computed-write-only-6d1a',
  redacted: 'MARKER-computed-redacted-8f3b',
  visible: 'MARKER-computed-visible-0a5c',
  readOnly: 'MARKER-computed-read-only-7e2f',
} as const;

const stringLiteral = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

/** A writer that produces one literal for `fieldId`, so its report value is the only leak. */
function computeRule(ruleId: string, fieldId: string, value: string): CompiledRule {
  return {
    ruleId,
    kind: 'compute',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: stringLiteral(value),
  };
}

const COMPUTE_RULES: readonly CompiledRule[] = [
  computeRule('r_masked', 'f_masked', COMPUTED_SENTINELS.masked),
  computeRule('r_hidden', 'f_hidden', COMPUTED_SENTINELS.hidden),
  computeRule('r_write_only', 'f_write_only', COMPUTED_SENTINELS.writeOnly),
  computeRule('r_redacted', 'f_redacted', COMPUTED_SENTINELS.redacted),
  computeRule('r_visible', 'f_visible', COMPUTED_SENTINELS.visible),
  computeRule('r_read_only', 'f_read_only', COMPUTED_SENTINELS.readOnly),
];

function computeSchema(): CompiledSchema {
  return {
    schemaId: 'no_disclosure_compute',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: COMPUTE_RULES,
  };
}

describe('a computed value on a target delivery withholds', () => {
  it('states no value for a masked, hidden, stored write-only or redacted target', () => {
    const report = evaluate(computeSchema(), INPUT, {});
    // `[ACCESS-7.1.6]`: the writer's own value is engine output, but delivery withholds the
    // target, and a report is delivery. The status stays PASS so the write itself is not
    // misreported as undecided.
    const canonical = canonicalizeRestricted(report);
    for (const sentinel of [
      COMPUTED_SENTINELS.masked,
      COMPUTED_SENTINELS.hidden,
      COMPUTED_SENTINELS.writeOnly,
      COMPUTED_SENTINELS.redacted,
    ]) {
      expect(canonical).not.toContain(sentinel);
    }
    expectNoSentinel('computed report', canonical);
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    for (const ruleId of ['r_masked', 'r_hidden', 'r_write_only', 'r_redacted']) {
      expect(byRule.get(ruleId)?.status, ruleId).toBe('PASS');
      expect(byRule.get(ruleId)?.value, ruleId).toBeUndefined();
    }
    // A deliverable target keeps its value: the fix withholds delivery, not computation. A
    // `read_only` field is deliverable, so only `masked`, `hidden`, a stored `write_only` and a
    // redaction lose it.
    expect(byRule.get('r_visible')?.value).toBe(COMPUTED_SENTINELS.visible);
    expect(byRule.get('r_visible')?.status).toBe('PASS');
    expect(byRule.get('r_read_only')?.value).toBe(COMPUTED_SENTINELS.readOnly);
    expect(byRule.get('r_read_only')?.status).toBe('PASS');
    expect(canonical).toContain(COMPUTED_SENTINELS.visible);
    expect(canonical).toContain(COMPUTED_SENTINELS.readOnly);
  });

  it('keeps the target field state withheld and the report body free of the sentinel', () => {
    const state = describeFormState(computeSchema(), INPUT);
    const canonical = canonicalizeRestricted(state.report);
    expect(canonical).not.toContain(COMPUTED_SENTINELS.masked);
    expect(canonical).not.toContain(COMPUTED_SENTINELS.hidden);
    expectNoSentinel('computed state report', canonical);
    const masked = state.fields.find((field) => field.fieldId === 'f_masked');
    const hidden = state.fields.find((field) => field.fieldId === 'f_hidden');
    expect(masked?.computation).toEqual({ kind: 'withheld' });
    expect(hidden?.computation).toEqual({ kind: 'withheld' });
    const maskedRule = state.report.rules.find((result) => result.ruleId === 'r_masked');
    expect(maskedRule?.status).toBe('PASS');
    expect(maskedRule?.value).toBeUndefined();
  });
});

const LIFTED_OVERLAY: AccessOverlay = {
  ...OVERLAY,
  allowMaskedRead: ['f_masked', 'f_hidden'],
};

/** One rule whose message arguments read the masked field the overlay lifts for expressions. */
const PARAMS_RULE: CompiledRule = {
  ruleId: 'r_params',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_visible',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.params',
  expr: { kind: 'compare', op: '==', args: [path('f_visible'), stringLiteral('not-on-screen')] },
  params: { masked: path('f_masked'), hidden: path('f_hidden') },
};

const LIFTED_INPUT = {
  values: VALUES,
  overlay: LIFTED_OVERLAY,
  redacted: [{ fieldId: 'f_redacted' }],
} as const;

describe('allowMaskedRead is a read lift, never a delivery lift', () => {
  it('states no message parameter a lifted read delivered', () => {
    const compiled = { ...schema(), schemaId: 'no_disclosure_params', rules: [PARAMS_RULE] };
    const report = evaluate(compiled, LIFTED_INPUT, {});
    expectNoSentinel('parameter report', canonicalizeRestricted(report));
    const rule = report.rules.find((result) => result.ruleId === 'r_params');
    // The expression decides the verdict on its own read; only the payload that would quote the
    // lifted values is dropped.
    expect(rule?.status).toBe('FAIL');
    expect(rule?.params).toBeUndefined();
    // The derived state is the surface a control reads, so its message arguments drop too.
    const state = describeFormState(compiled, LIFTED_INPUT);
    expectNoSentinel('parameter state', JSON.stringify(state));
    const message = state.fields
      .find((field) => field.fieldId === 'f_visible')
      ?.messages.find((entry) => entry.ruleId === 'r_params');
    expect(message?.messageKey).toBe('validate.params');
    expect(message?.params).toBeUndefined();
  });

  it('records no lookup key a lifted read delivered', () => {
    const store = new MemoryLookupStore([
      {
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SENTINELS.masked, SENTINELS.hidden],
      },
    ]);
    const lookupRule: CompiledRule = {
      ruleId: 'r_lookup',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.lookup',
      expr: {
        kind: 'call',
        op: 'in_set',
        args: [path('t_codes'), path('f_masked')],
      },
    };
    const compiled = { ...schema(), schemaId: 'no_disclosure_lookup', rules: [lookupRule] };
    const report = evaluate(compiled, LIFTED_INPUT, { lookup: store });
    // The key would be `lookups[].key`, which a report, an export and `explain()` all carry.
    expectNoSentinel('lookup report', canonicalizeRestricted(report));
    expect(report.lookups ?? []).toEqual([]);
    const explanation = explain(compiled, LIFTED_INPUT, { lookup: store });
    expectNoSentinel('lookup explain', JSON.stringify(explanation));
    expect(explanation.lookups).toEqual([]);
    expect(report.rules.find((result) => result.ruleId === 'r_lookup')?.status).toBe('UNKNOWN');
  });

  it('states no presentation readout a lifted read delivered', () => {
    const view = evaluatePresentation(
      {
        ...schema(),
        schemaId: 'no_disclosure_readout',
        rules: [],
        layout: [
          {
            kind: 'summary_card',
            titleKey: 'layout.summary',
            readouts: [
              { labelKey: 'layout.masked', value: path('f_masked') },
              { labelKey: 'layout.hidden', value: path('f_hidden') },
            ],
          },
        ],
      },
      LIFTED_INPUT,
    );
    expectNoSentinel('readout presentation', canonicalizeRestricted(view));
    const card = view[0];
    if (card?.kind !== 'summary_card') throw new Error('the layout has no summary card');
    expect(card.readouts?.map((readout) => readout.value)).toEqual([undefined, undefined]);
  });
});

describe('session-written write_only values are withheld from diagnostic payloads', () => {
  const SESSION_PIN = 'PIN-9931';

  /**
   * The record a respondent typed the PIN into, with the session write that unlocked its control.
   *
   * `f_pin` is `write_only`, so `[ACCESS-1.3.1]` lets this session's own value reach the control,
   * the rules and the submission projection, and nothing may quote it.
   */
  function pinInput(
    values: Readonly<Record<string, WireValue>>,
    writes: readonly FieldRef[] = [{ fieldId: 'f_pin' }],
    writeOnlyFieldId = 'f_pin',
  ): EvaluationInput {
    return {
      values: { ...values },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: writeOnlyFieldId, access: 'write_only' }],
      },
      sessionWrites: writes,
    };
  }

  const trueLiteral: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
  const pinLength: ExprNode = {
    kind: 'compare',
    op: '>=',
    args: [
      { kind: 'call', op: 'len', args: [path('f_pin')] },
      { kind: 'literal', domain: 'integer', value: 12 },
    ],
  };

  it.each(['text', 'password'] as const)(
    'keeps a session-written write_only %s field editable and validated while withholding rule and blocker params',
    (control) => {
      const compiled: CompiledSchema = {
        schemaId: `no_disclosure_write_only_${control}`,
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_pin', primitive: 'string', control }],
        rules: [
          {
            ruleId: 'r_pin_block',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_pin',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.pin_block',
            expr: {
              kind: 'compare',
              op: '>=',
              args: [
                { kind: 'call', op: 'len', args: [path('f_pin')] },
                { kind: 'literal', domain: 'integer', value: 12 },
              ],
            },
            params: { pin: path('f_pin') },
          },
          {
            ruleId: 'r_pin_warn',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_pin',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'validate.pin_warn',
            expr: {
              kind: 'compare',
              op: '==',
              args: [path('f_pin'), stringLiteral('EXPECTED-LONG-PIN')],
            },
            params: { pin: path('f_pin') },
          },
        ],
      };
      const input = pinInput({ f_pin: SESSION_PIN });

      const report = evaluate(compiled, input, {});
      // `[ACCESS-1.3.1]`: session-written write_only values still evaluate format/length rules.
      const blockRule = report.rules.find((result) => result.ruleId === 'r_pin_block');
      const warnRule = report.rules.find((result) => result.ruleId === 'r_pin_warn');
      expect(blockRule?.status).toBe('FAIL');
      expect(warnRule?.status).toBe('FAIL');
      // Diagnostic parameters must never quote the write_only value into the sealed report.
      expect(blockRule?.params).toBeUndefined();
      expect(warnRule?.params).toBeUndefined();
      expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);

      const state = describeFormState(compiled, input, {});
      // The editing control keeps what the user typed, and submission still exports sessionWrites.
      expect(state.verdict).toBe('BLOCKED');
      const field = state.fields.find((entry) => entry.fieldId === 'f_pin');
      expect(field?.value).toEqual({ kind: 'value', value: SESSION_PIN });
      expect(exportSubmission(compiled, input, {})).toEqual({ f_pin: SESSION_PIN });
      // Neither field messages nor blockers may carry the write_only secret in params.
      expect(
        field?.messages.find((entry) => entry.ruleId === 'r_pin_block')?.params,
      ).toBeUndefined();
      expect(
        field?.messages.find((entry) => entry.ruleId === 'r_pin_warn')?.params,
      ).toBeUndefined();
      const blocker = state.blockers.find(
        (entry) => entry.kind === 'rule' && entry.ruleId === 'r_pin_block',
      );
      expect(blocker).toBeDefined();
      expect(blocker?.kind === 'rule' ? blocker.params : undefined).toBeUndefined();
    },
  );

  it('withholds params referencing a session-written write_only member inside a nested record', () => {
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_record',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_auth',
          primitive: 'record',
          fields: [
            { fieldId: 'f_label', primitive: 'string', control: 'text' },
            { fieldId: 'f_pin', primitive: 'string', control: 'password' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_member_param',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.member_param',
          expr: { kind: 'compare', op: '==', args: [path('f_auth.f_pin'), stringLiteral('other')] },
          params: { pin: path('f_auth.f_pin') },
        },
        {
          ruleId: 'r_record_param',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.record_param',
          expr: { kind: 'compare', op: '==', args: [path('f_auth.f_pin'), stringLiteral('other')] },
          params: { auth: path('f_auth') },
        },
      ],
    };
    const input = pinInput({ f_auth: { f_label: 'badge', f_pin: SESSION_PIN } });

    const report = evaluate(compiled, input, {});
    expect(report.rules.map((result) => [result.ruleId, result.status, result.params])).toEqual([
      ['r_member_param', 'FAIL', undefined],
      ['r_record_param', 'FAIL', undefined],
    ]);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });

  it('withholds params referencing a session-written write_only cell in a repeating row', () => {
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_pin', primitive: 'string', control: 'password' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_row_pin',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.row_pin',
          expr: {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'call', op: 'len', args: [path('$it.f_pin')] },
              { kind: 'literal', domain: 'integer', value: 12 },
            ],
          },
          params: { pin: path('$it.f_pin') },
        },
      ],
    };
    const input = pinInput(
      {
        f_rows: [{ f_row_key: 'r1', f_pin: SESSION_PIN }],
      },
      [{ fieldId: 'f_pin', rowKey: 'r1' }],
    );

    const report = evaluate(compiled, input, {});
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]?.status).toBe('FAIL');
    expect(report.rules[0]?.params).toBeUndefined();
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);

    const state = describeFormState(compiled, input, {});
    const blocker = state.blockers.find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_row_pin',
    );
    expect(blocker).toBeDefined();
    expect(blocker?.kind === 'rule' ? blocker.params : undefined).toBeUndefined();
  });

  it('withholds option unavailableParams referencing a session-written write_only field', () => {
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_option_params',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password' },
        {
          fieldId: 'f_mode',
          primitive: 'string',
          control: 'select',
          options: [
            {
              code: 'fast',
              labelKey: 'opt.fast',
              availableWhen: {
                kind: 'compare',
                op: '>=',
                args: [
                  { kind: 'call', op: 'len', args: [path('f_pin')] },
                  { kind: 'literal', domain: 'integer', value: 12 },
                ],
              },
              unavailableMessageKey: 'opt.fast.unavailable',
              unavailableParams: { pin: path('f_pin') },
            },
          ],
        },
      ],
    };
    const input = pinInput({ f_pin: SESSION_PIN, f_mode: 'fast' });

    const state = describeFormState(compiled, input, {});
    const mode = state.fields.find((entry) => entry.fieldId === 'f_mode');
    const fast = mode?.unavailableOptions?.find((entry) => entry.code === 'fast');
    expect(fast?.messageKey).toBe('opt.fast.unavailable');
    expect(fast?.params).toBeUndefined();
    const blocker = state.blockers.find((entry) => entry.kind === 'unavailableOption');
    expect(blocker).toBeDefined();
    expect(blocker?.kind === 'unavailableOption' ? blocker.params : undefined).toBeUndefined();
  });

  /** One field, so a gate, a screen or an alternative has somewhere to read the PIN from. */
  const PIN_ONLY: readonly CompiledField[] = [
    { fieldId: 'f_pin', primitive: 'string', control: 'password' },
  ];

  function gateSchema(): CompiledSchema {
    return {
      schemaId: 'no_disclosure_write_only_gate',
      schemaVersion: 1,
      exprVersion: 1,
      fields: PIN_ONLY,
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'gate.blocked',
          expr: trueLiteral,
          gate: {
            hard: false,
            items: [
              {
                itemId: 'g_pin',
                messageKey: 'gate.pin',
                expr: pinLength,
                params: { pin: path('f_pin') },
              },
            ],
          },
        },
      ],
    };
  }

  it('withholds a gate item params that quotes a session-written write_only field', () => {
    const report = evaluate(gateSchema(), pinInput({ f_pin: SESSION_PIN }), {});
    const gate = report.gates?.['r_gate'];
    if (gate === undefined || !('items' in gate)) throw new Error('the gate stated no items');
    // The item still decides from the value the session holds; only its payload is refused.
    expect(gate.items.map((item) => [item.itemId, item.status, item.params])).toEqual([
      ['g_pin', 'FAIL', undefined],
    ]);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });

  it('withholds a screen reason params that quotes a session-written write_only field', () => {
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_screen',
      schemaVersion: 1,
      exprVersion: 1,
      fields: PIN_ONLY,
      rules: [
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'screen.rows',
          expr: trueLiteral,
          reasons: [
            {
              code: 'pin_short',
              messageKey: 'screen.pin_short',
              when: trueLiteral,
              params: { pin: path('f_pin') },
            },
          ],
        },
      ],
    };
    const report = evaluate(compiled, pinInput({ f_pin: SESSION_PIN }), {});
    const reasons = report.screens?.['r_screen']?.reasons ?? [];
    expect(reasons.map((reason) => [reason.code, reason.params])).toEqual([
      ['pin_short', undefined],
    ]);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });

  it('offers no alternative value that quotes a session-written write_only field', () => {
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_suggestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: PIN_ONLY,
      rules: [
        {
          ruleId: 'r_pin',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin',
          expr: pinLength,
          suggests: [
            {
              labelKey: 'suggest.reuse',
              operations: [{ kind: 'value', ref: { fieldId: 'f_pin' }, value: path('f_pin') }],
            },
          ],
        },
      ],
    };
    const report = evaluate(compiled, pinInput({ f_pin: SESSION_PIN }), {});
    const result = report.rules.find((entry) => entry.ruleId === 'r_pin');
    expect(result?.status).toBe('FAIL');
    expect(Object.hasOwn(result ?? {}, 'suggestions')).toBe(false);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });

  it('states no chrome readout that quotes a session-written write_only value, yet still decides visibility', () => {
    const compiled: CompiledSchema = {
      ...gateSchema(),
      rules: [],
      layout: [
        {
          kind: 'callout',
          tone: 'warning',
          textKey: 'layout.pin',
          params: { pin: path('f_pin') },
          visibleWhen: pinLength,
        },
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.pin', value: path('f_pin') }],
        },
      ],
    };
    const view = evaluatePresentation(compiled, pinInput({ f_pin: SESSION_PIN }));
    expectNoSentinel('session presentation', canonicalizeRestricted(view));
    const callout = view[0];
    if (callout?.kind !== 'callout') throw new Error('the layout has no callout');
    // The session's own value decides chrome, which states no value either way.
    expect(callout.visible).toBe(false);
    expect(callout.params).toBeUndefined();
    const card = view[1];
    if (card?.kind !== 'summary_card') throw new Error('the layout has no summary card');
    expect(card.readouts?.map((readout) => readout.value)).toEqual([undefined]);
  });

  it('records no lookup key for a dataset question asked of a session-written write_only field', () => {
    const store = new MemoryLookupStore([
      {
        tableId: 't_pins',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SESSION_PIN],
      },
    ]);
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: PIN_ONLY,
      rules: [
        {
          ruleId: 'r_in_set',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_listed',
          expr: { kind: 'call', op: 'in_set', args: [path('t_pins'), path('f_pin')] },
        },
      ],
    };
    const report = evaluate(compiled, pinInput({ f_pin: SESSION_PIN }), { lookup: store });
    // The membership value becomes `lookups[].key`, which a sealed report cannot omit once the
    // question is decided, so the question goes undecided and records no provenance.
    expect(report.lookups ?? []).toEqual([]);
    expect(report.rules.find((entry) => entry.ruleId === 'r_in_set')?.status).toBe('UNKNOWN');
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });

  it('records no lookup key for a dataset question inside a binder-held array comprehension', () => {
    const store = new MemoryLookupStore([
      {
        tableId: 't_pins',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SESSION_PIN],
      },
    ]);
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_nested_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_pins',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_nested_in_set',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_pins',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_listed',
          expr: {
            kind: 'call',
            op: 'all',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'pin' },
                source: path('$it.f_pins'),
                predicate: {
                  kind: 'call',
                  op: 'in_set',
                  args: [path('t_pins'), path('pin')],
                },
              },
            ],
          },
        },
      ],
    };
    const input = pinInput(
      { f_rows: [{ f_row_key: 'r1', f_pins: [SESSION_PIN] }] },
      [{ fieldId: 'f_pins', rowKey: 'r1' }],
      'f_pins',
    );

    const report = evaluate(compiled, input, { lookup: store });
    const result = report.rules.find((entry) => entry.ruleId === 'r_nested_in_set');
    expect({
      lookups: report.lookups ?? [],
      status: result?.status,
      reportOmitsPin: !canonicalizeRestricted(report).includes(SESSION_PIN),
    }).toEqual({ lookups: [], status: 'UNKNOWN', reportOmitsPin: true });
  });

  it('records no lookup key for a dataset question inside a declared-array comprehension', () => {
    const store = new MemoryLookupStore([
      {
        tableId: 't_pins',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SESSION_PIN],
      },
    ]);
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_declared_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_pins',
          primitive: 'array',
          options: [{ code: SESSION_PIN, labelKey: 'pin.hidden' }],
        },
      ],
      rules: [
        {
          ruleId: 'r_declared_in_set',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_listed',
          expr: {
            kind: 'call',
            op: 'all',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'pin' },
                source: path('f_pins'),
                predicate: {
                  kind: 'call',
                  op: 'in_set',
                  args: [path('t_pins'), path('pin')],
                },
              },
            ],
          },
        },
      ],
    };
    const input = pinInput({ f_pins: [SESSION_PIN] }, [{ fieldId: 'f_pins' }], 'f_pins');

    const report = evaluate(compiled, input, { lookup: store });
    const result = report.rules.find((entry) => entry.ruleId === 'r_declared_in_set');
    expect({
      lookups: report.lookups ?? [],
      status: result?.status,
      reportOmitsPin: !canonicalizeRestricted(report).includes(SESSION_PIN),
    }).toEqual({ lookups: [], status: 'UNKNOWN', reportOmitsPin: true });
  });

  it.each([
    { name: 'list-literal', source: { kind: 'list', items: [path('f_pin')] } },
    {
      name: 'computed list',
      source: {
        kind: 'call',
        op: 'reverse',
        args: [{ kind: 'list', items: [path('f_pin')] }],
      },
    },
  ] as const satisfies readonly { readonly name: string; readonly source: ExprNode }[])(
    'records no lookup key for a dataset question inside a $name comprehension',
    ({ source }) => {
      const store = new MemoryLookupStore([
        {
          tableId: 't_pins',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'set',
          values: [SESSION_PIN],
        },
      ]);
      const compiled: CompiledSchema = {
        schemaId: 'no_disclosure_write_only_list_lookup',
        schemaVersion: 1,
        exprVersion: 1,
        fields: PIN_ONLY,
        rules: [
          {
            ruleId: 'r_list_in_set',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.pin_listed',
            expr: {
              kind: 'call',
              op: 'all',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'pin' },
                  source,
                  predicate: {
                    kind: 'call',
                    op: 'in_set',
                    args: [path('t_pins'), path('pin')],
                  },
                },
              ],
            },
          },
        ],
      };

      const report = evaluate(compiled, pinInput({ f_pin: SESSION_PIN }), { lookup: store });
      const result = report.rules.find((entry) => entry.ruleId === 'r_list_in_set');
      expect({
        lookups: report.lookups ?? [],
        status: result?.status,
        reportOmitsPin: !canonicalizeRestricted(report).includes(SESSION_PIN),
      }).toEqual({ lookups: [], status: 'UNKNOWN', reportOmitsPin: true });
    },
  );

  it('records no lookup key for a dataset question inside a binder-valued list comprehension', () => {
    const store = new MemoryLookupStore([
      {
        tableId: 't_pins',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SESSION_PIN],
      },
    ]);
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_scoped_list_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_pin', primitive: 'string', control: 'password' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_scoped_list_in_set',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_listed',
          expr: {
            kind: 'call',
            op: 'all',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'pin' },
                source: { kind: 'list', items: [path('$it.f_pin')] },
                predicate: {
                  kind: 'call',
                  op: 'in_set',
                  args: [path('t_pins'), path('pin')],
                },
              },
            ],
          },
        },
      ],
    };
    const input = pinInput({ f_rows: [{ f_row_key: 'r1', f_pin: SESSION_PIN }] }, [
      { fieldId: 'f_pin', rowKey: 'r1' },
    ]);

    const report = evaluate(compiled, input, { lookup: store });
    const result = report.rules.find((entry) => entry.ruleId === 'r_scoped_list_in_set');
    expect({
      lookups: report.lookups ?? [],
      status: result?.status,
      reportOmitsPin: !canonicalizeRestricted(report).includes(SESSION_PIN),
    }).toEqual({ lookups: [], status: 'UNKNOWN', reportOmitsPin: true });
  });

  it('records no lookup key for a dataset question over an array whose rows repeat a key', () => {
    // A repeated natural key names no row, so the read is answered at the declaration: the
    // `write_only` member stays unquotable even though the session wrote the value and delivery
    // therefore shows it (`[ACCESS-1.3.4]`).
    const store = new MemoryLookupStore([
      {
        tableId: 't_pins',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SESSION_PIN],
      },
    ]);
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_repeated_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_pin', primitive: 'string', control: 'password' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_repeated_in_set',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_listed',
          expr: {
            kind: 'call',
            op: 'all',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'row' },
                source: path('f_rows'),
                predicate: {
                  kind: 'call',
                  op: 'in_set',
                  args: [path('t_pins'), path('row.f_pin')],
                },
              },
            ],
          },
        },
      ],
    };
    const input: EvaluationInput = {
      values: {
        f_rows: [
          { f_key: 'dup', f_pin: SESSION_PIN },
          { f_key: 'dup', f_pin: SESSION_PIN },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_pin', access: 'write_only' }],
      },
      sessionWrites: [{ fieldId: 'f_pin', rowKey: 'dup' }],
    };

    const report = evaluate(compiled, input, { lookup: store });
    const result = report.rules.find((entry) => entry.ruleId === 'r_repeated_in_set');
    expect({
      lookups: report.lookups ?? [],
      status: result?.status,
      reportOmitsPin: !canonicalizeRestricted(report).includes(SESSION_PIN),
    }).toEqual({ lookups: [], status: 'UNKNOWN', reportOmitsPin: true });
  });

  it('records no lookup key for a dataset question asked through a repeating-row binder', () => {
    const store = new MemoryLookupStore([
      {
        tableId: 't_pins',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [SESSION_PIN],
      },
    ]);
    const compiled: CompiledSchema = {
      schemaId: 'no_disclosure_write_only_scoped_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_pin', primitive: 'string', control: 'password' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_scoped_in_set',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pin_listed',
          expr: { kind: 'call', op: 'in_set', args: [path('t_pins'), path('$it.f_pin')] },
        },
      ],
    };
    const input = pinInput({ f_rows: [{ f_row_key: 'r1', f_pin: SESSION_PIN }] }, [
      { fieldId: 'f_pin', rowKey: 'r1' },
    ]);

    const report = evaluate(compiled, input, { lookup: store });
    const result = report.rules.find((entry) => entry.ruleId === 'r_scoped_in_set');
    expect({
      lookups: report.lookups ?? [],
      status: result?.status,
      reportOmitsPin: !canonicalizeRestricted(report).includes(SESSION_PIN),
    }).toEqual({ lookups: [], status: 'UNKNOWN', reportOmitsPin: true });
  });
});

describe('a partly withheld array quoted by one parameter', () => {
  const SESSION_PIN = 'PIN-9931';

  /** Two rows of one array, so one row can carry a withheld cell the other still carries. */
  function arraySchema(): CompiledSchema {
    return {
      schemaId: 'no_disclosure_write_only_array_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_pin', primitive: 'string', control: 'password' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_rows',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.rows',
          expr: {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'call', op: 'len', args: [path('f_rows')] },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
          params: { rows: path('f_rows') },
        },
      ],
    };
  }

  const INPUT = {
    values: {
      f_rows: [
        { f_key: 'r1', f_pin: SESSION_PIN },
        { f_key: 'r2', f_pin: 'stored-secret' },
      ],
    },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_write' as const,
      rules: [{ kind: 'exact' as const, match: 'f_pin', access: 'write_only' as const }],
    },
  };

  it('withholds the parameter when a session write left one row carrying the value', () => {
    // Row `r2` was stripped, so the union of removed paths names `f_pin`; row `r1` still carries
    // the cell this session wrote, which no payload may quote.
    const report = evaluate(
      arraySchema(),
      { ...INPUT, sessionWrites: [{ fieldId: 'f_pin', rowKey: 'r1' }] },
      {},
    );
    const result = report.rules.find((entry) => entry.ruleId === 'r_rows');
    expect(result?.status).toBe('FAIL');
    expect(result?.params).toBeUndefined();
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });

  it('keeps the parameter when every row was stripped of the withheld member', () => {
    // With no session write both rows lost `f_pin`, so the array the parameter would quote carries
    // no withheld cell and the payload is the record's own readable data.
    const report = evaluate(arraySchema(), INPUT, {});
    const result = report.rules.find((entry) => entry.ruleId === 'r_rows');
    expect(result?.params).toEqual({ rows: [{ f_key: 'r1' }, { f_key: 'r2' }] });
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
  });
});
