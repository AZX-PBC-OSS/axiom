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
  EvaluationReport,
  ExprNode,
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
