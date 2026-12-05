import { describe, expect, it } from 'vitest';
import {
  accessFor,
  describeFormState,
  deriveFormState,
  evaluate,
  evaluateForm,
  evaluateGate,
  resolveOverlay,
  toAccessOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * Boundary checks over the overlay algebra and the derived form state: the answers this
 * layer produces must agree with the verdict the rest of the engine already publishes.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  const gateIds = rules.filter((rule) => rule.kind === 'gate').map((rule) => rule.ruleId);
  return {
    schemaId: 'form_state_boundaries',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
    ...(gateIds.length === 1 && gateIds[0] !== undefined ? { primaryGateId: gateIds[0] } : {}),
  };
}

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
];

function gateRule(expr: ExprNode, itemExpr: ExprNode): CompiledRule {
  return {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'gate.blocked',
    expr,
    gate: { hard: true, items: [{ itemId: 'i1', messageKey: 'gate.item', expr: itemExpr }] },
  };
}

const OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_only',
  rules: [{ kind: 'exact', match: 'f_name', access: 'read_write' }],
};

describe('readiness against the gate verdict', () => {
  it('is not ready when a gate is blocked by its own expression while every item passes', () => {
    const compiled = schema(FIELDS, [gateRule(FALSE, TRUE)]);
    const input = { values: {}, overlay: OVERLAY };
    const report = evaluate(compiled, input, {});
    const state = describeFormState(compiled, input);

    // The engine's own gate surface refuses submission for this record.
    expect(report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('FAIL');
    expect(state.gates.map((gate) => [gate.gateId, gate.items.length, gate.outcome])).toEqual([
      ['r_gate', 1, 'BLOCKED'],
    ]);
    const decision = evaluateGate(compiled, input, {});
    expect(decision.hasGate && decision.outcome).toBe('BLOCKED');

    // So readiness cannot say the form may be submitted.
    expect(state.ready).toBe(false);
  });
});

describe('the container level spelling', () => {
  const RECORD_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [{ fieldId: 'f_child', primitive: 'string' }],
    },
  ];

  it('accepts the `recordFieldId.*` match the access spec states', () => {
    // `[ACCESS-2.1.3]` states the container level as `container` (`recordFieldId.*`).
    const value = toAccessOverlay({
      accessVersion: 1,
      defaultAccess: 'hidden',
      rules: [{ kind: 'container', match: 'f_record.*', access: 'read_write' }],
    });
    const resolved = resolveOverlay(RECORD_FIELDS, value);
    expect(accessFor(resolved, { fieldId: 'f_record' }, new Set())).toBe('read_write');
    expect(accessFor(resolved, { fieldId: 'f_child' }, new Set())).toBe('read_write');
  });
});

describe('withheld values in the derived state', () => {
  const RECORD_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [
        { fieldId: 'f_child', primitive: 'string' },
        { fieldId: 'f_secret', primitive: 'string' },
      ],
    },
  ];

  it('withholds a record whose member is masked', () => {
    const compiled = schema(RECORD_FIELDS, []);
    const state = describeFormState(compiled, {
      values: { f_record: { f_child: 'visible', f_secret: 'MARKER-member' } },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_only',
        rules: [
          { kind: 'exact', match: 'f_record', access: 'read_write' },
          { kind: 'exact', match: 'f_child', access: 'read_write' },
          { kind: 'exact', match: 'f_secret', access: 'masked' },
        ],
      },
    });
    const record = state.fields.find((field) => field.fieldId === 'f_record');
    expect(record?.value.kind).toBe('withheld');
    expect(JSON.stringify(state)).not.toContain('MARKER-member');
  });

  it('keeps a masked value withheld even when allowMaskedRead names the field', () => {
    // `allowMaskedRead` lifts a mask for expression reads only; delivery and the derived
    // state must not widen with it, and it never lifts a stored `write_only` value.
    const compiled = schema(
      [
        { fieldId: 'f_masked', primitive: 'string' },
        { fieldId: 'f_hidden', primitive: 'string' },
        { fieldId: 'f_secret', primitive: 'string' },
      ],
      [
        {
          ruleId: 'r_reads_secret',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_masked' },
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: {
        f_masked: 'MARKER-lifted',
        f_hidden: 'MARKER-hidden-lifted',
        f_secret: 'MARKER-write-only-lifted',
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_only',
        allowMaskedRead: ['f_masked', 'f_hidden', 'f_secret'],
        rules: [
          { kind: 'exact', match: 'f_masked', access: 'masked' },
          { kind: 'exact', match: 'f_hidden', access: 'hidden' },
          { kind: 'exact', match: 'f_secret', access: 'write_only' },
          { kind: 'exact', match: 'f_name', access: 'read_write' },
        ],
      },
    });
    const masked = state.fields.find((field) => field.fieldId === 'f_masked');
    expect(masked?.value).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(state.fields.find((field) => field.fieldId === 'f_secret')?.value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    // The rule the list unlocks did read the value, so the report carries it as the rule's
    // output; the field's own state never does.
    const serialised = JSON.stringify({ fields: state.fields });
    expect(serialised).not.toContain('MARKER-lifted');
    expect(serialised).not.toContain('MARKER-hidden-lifted');
    expect(serialised).not.toContain('MARKER-write-only-lifted');
  });

  it('reports every row of a container a row-scoped rule withholds as withheld', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string' },
            { fieldId: 'f_note', primitive: 'string' },
          ],
        },
      ],
      [],
    );
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_note: 'MARKER-row-one' },
          { f_row_key: 'r2', f_note: 'MARKER-row-two' },
        ],
      },
      overlay: {
        accessVersion: 2,
        defaultAccess: 'read_only',
        rules: [
          { kind: 'exact', match: 'f_rows', access: 'read_write' },
          { kind: 'exact', match: 'f_rows@string:r1', access: 'hidden' },
        ],
      },
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.access).toBe('hidden');
    expect(rows?.visible).toBe(false);
    expect(rows?.rows?.map((row) => [row.rowKey, row.value.kind])).toEqual([
      ['r1', 'withheld'],
      ['r2', 'withheld'],
    ]);
    expect(JSON.stringify(state)).not.toContain('MARKER-row-one');
    expect(JSON.stringify(state)).not.toContain('MARKER-row-two');
  });
});

describe('a required field holding an unwireable value', () => {
  const REQUIRED_QTY: readonly CompiledRule[] = [
    {
      ruleId: 'r_qty',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_qty',
      evaluateOn: 'client',
      expr: TRUE,
    },
  ];

  const QTY_OVERLAY: AccessOverlay = {
    accessVersion: 1,
    defaultAccess: 'read_only',
    rules: [{ kind: 'exact', match: 'f_qty', access: 'read_write' }],
  };

  it('does not claim a required integer is satisfied by a value its declaration refuses', () => {
    const compiled = schema(
      [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      REQUIRED_QTY,
    );
    const state = describeFormState(compiled, {
      values: { f_qty: 'not-an-integer' },
      overlay: QTY_OVERLAY,
    });
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    // The engine's own `empty(f_qty)` answers UNKNOWN with an `ENGINE_ERROR`, so the
    // requirement is undetermined rather than satisfied, and readiness refuses it.
    expect([qty?.value.kind, qty?.missingRequired]).toEqual(['absent', 'undetermined']);
    expect(state.ready).toBe(false);
  });

  it('still satisfies a required field whose value is one its declaration accepts', () => {
    const compiled = schema(
      [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      REQUIRED_QTY,
    );
    const state = describeFormState(compiled, { values: { f_qty: 0 }, overlay: QTY_OVERLAY });
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    expect(qty?.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
  });

  it('satisfies a required field a writer owns, whatever the submitted value', () => {
    // The reader answers the writer's value, so a stale submitted value its declaration
    // refuses says nothing about the field: over-blocking here would refuse a form the
    // engine itself reads and passes.
    const compiled = schema(
      [
        { fieldId: 'f_src', primitive: 'integer' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
      [
        ...REQUIRED_QTY,
        {
          ruleId: 'r_qty_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_qty',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'integer', value: 7 },
        },
        {
          ruleId: 'r_qty_seen',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_qty',
          severity: 'block',
          messageKey: 'validate.qty_seen',
          evaluateOn: 'client',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_qty' },
              { kind: 'literal', domain: 'integer', value: 7 },
            ],
          },
        },
      ],
    );
    const input = { values: { f_qty: 'stale-garbage' }, overlay: QTY_OVERLAY };
    expect(evaluate(compiled, input, {}).status).toBe('PASS');
    const state = describeFormState(compiled, input);
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    expect(qty?.systemComputed).toBe(true);
    expect(qty?.computation).toEqual({ kind: 'value', value: 7 });
    expect(qty?.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
  });
});

describe('a row whose member the declaration refuses', () => {
  const ROW_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string' },
        { fieldId: 'f_qty', primitive: 'integer' },
      ],
    },
  ];

  it('reports the row absent rather than spelling a value the declaration refuses', () => {
    // `ValueState` promises a canonical wire value. The container's own entry already says
    // `absent` for this record, and the member's row entry says `absent` too, so a row value
    // carrying the refused text would be a third answer about one record — and one a caller
    // trusting the type would echo straight back into the next submission.
    const compiled = schema(ROW_FIELDS, []);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_key: 'r1', f_qty: 'MARKER-garbage' }] },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.value).toEqual({ kind: 'absent' });
    expect(rows?.rows?.map((row) => [row.rowKey, row.value])).toEqual([['r1', { kind: 'absent' }]]);
    expect(JSON.stringify(state)).not.toContain('MARKER-garbage');
  });

  it('delivers a canonical row value the declaration accepts', () => {
    const compiled = schema(ROW_FIELDS, []);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_key: 'r1', f_qty: 2 }] },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rows?.[0]?.value).toEqual({ kind: 'value', value: { f_key: 'r1', f_qty: 2 } });
  });
});

describe('determinism', () => {
  const FIELDS_WITH_ROWS: readonly CompiledField[] = [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_other', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string' },
        { fieldId: 'f_qty', primitive: 'integer' },
      ],
    },
  ];

  it('serialises one record identically on every derivation', () => {
    // The derived state is a pure function of the record and the overlay: no clock, no
    // randomness and no process-dependent ordering, so one record serialises one way. A
    // carried value keeps the member order the caller supplied, which is the record's own
    // shape rather than a derivation of it.
    const compiled = schema(FIELDS_WITH_ROWS, []);
    const input = {
      values: {
        f_name: 'Ada',
        f_other: 'Babbage',
        f_rows: [{ f_key: 'r1', f_qty: 2 }],
      },
      overlay: OVERLAY,
    };
    const first = describeFormState(compiled, input);
    expect(JSON.stringify(describeFormState(compiled, input))).toBe(JSON.stringify(first));
    expect(JSON.stringify(deriveFormState(compiled, evaluateForm(compiled, input)))).toBe(
      JSON.stringify(first),
    );
  });
});

describe('a block rule the engine could not decide', () => {
  const qtySchema = (rules: readonly CompiledRule[]): CompiledSchema =>
    schema([{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }], rules);

  const QTY_READING: ExprNode = {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_qty' },
      { kind: 'literal', domain: 'integer', value: 1 },
    ],
  };

  function check(ruleId: string, expr: ExprNode): CompiledRule {
    return {
      ruleId,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      messageKey: `validate.${ruleId}`,
      evaluateOn: 'client',
      expr,
    };
  }

  it('blocks when its expression raises on a value the declaration refuses', () => {
    // `[RULES-2.1.9]`: a rule whose expression raises reports `UNKNOWN`, carries
    // `ENGINE_ERROR` and blocks. The report says `UNKNOWN` and the field is present, so
    // nothing else in the derivation would refuse the submission.
    const compiled = qtySchema([check('r_qty_check', QTY_READING)]);
    const input = { values: { f_qty: 'garbage' }, overlay: OVERLAY };
    const state = describeFormState(compiled, input);
    expect(state.report.status).toBe('UNKNOWN');
    expect(state.report.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['ENGINE_ERROR']);
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_qty_check', fieldId: 'f_qty', messageKey: 'validate.r_qty_check' },
    ]);
    expect(state.ready).toBe(false);
  });

  it('blocks a row-scoped rule the engine could not decide', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string' },
            { fieldId: 'f_qty', primitive: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_row_check',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_qty',
          severity: 'block',
          messageKey: 'validate.row_check',
          evaluateOn: 'client',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: '$it.f_qty' },
              { kind: 'literal', domain: 'integer', value: 1 },
            ],
          },
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_key: 'r1', f_qty: 'garbage' }] },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_rows', access: 'read_write' }],
      },
    });
    expect(state.report.status).toBe('UNKNOWN');
    expect(state.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_row_check',
      fieldId: 'f_qty',
      messageKey: 'validate.row_check',
    });
    expect(state.ready).toBe(false);
  });

  it('skips a rule whose only undecided cause is a read it may not perform', () => {
    // The counterpart boundary: a rule reading a masked field is `UNKNOWN` with a warn
    // diagnostic. The refusal is the client's limitation rather than a question the respondent
    // can answer, so readiness skips the check and the record submits (`RULES-2.1.1`) while the
    // report keeps stating `UNKNOWN` exactly as it did.
    const compiled = schema(
      [
        { fieldId: 'f_secret', primitive: 'string' },
        { fieldId: 'f_name', primitive: 'string' },
      ],
      [
        {
          ruleId: 'r_denied_check',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_name',
          severity: 'block',
          messageKey: 'validate.denied',
          evaluateOn: 'client',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_secret' },
              { kind: 'literal', domain: 'string', value: 'x' },
            ],
          },
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: { f_secret: 'stored' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
      },
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_denied_check')?.status).toBe(
      'UNKNOWN',
    );
    expect(
      state.report.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity]),
    ).toEqual([['ACCESS_DENIED', 'warn']]);
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.hasUndeterminedChecks).toBe(false);
    expect(state.ready).toBe(true);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps a check open when a readable input it read was never filled', () => {
    // The same undecided outcome from a cause the respondent can settle: an input the client may
    // read that holds nothing. A refusal is not the whole reason here, so the check stays open
    // and the record does not submit (`RULES-2.1.1`).
    const compiled = schema(
      [
        { fieldId: 'f_secret', primitive: 'string' },
        { fieldId: 'f_other', primitive: 'integer' },
        { fieldId: 'f_name', primitive: 'string' },
      ],
      [
        {
          ruleId: 'r_denied_check',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_name',
          severity: 'block',
          messageKey: 'validate.denied',
          evaluateOn: 'client',
          expr: {
            kind: 'and',
            args: [
              {
                kind: 'compare',
                op: '==',
                args: [
                  { kind: 'path', path: 'f_secret' },
                  { kind: 'literal', domain: 'string', value: 'x' },
                ],
              },
              {
                kind: 'compare',
                op: '>',
                args: [
                  { kind: 'path', path: 'f_other' },
                  { kind: 'literal', domain: 'integer', value: 0 },
                ],
              },
            ],
          },
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: { f_secret: 'stored' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
      },
    });
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_denied_check',
        fieldId: 'f_name',
        messageKey: 'validate.denied',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });
});

describe('the gate fold readiness reads', () => {
  function gateRuleWith(
    expr: ExprNode,
    itemExpr: ExprNode,
    options: { readonly hard?: boolean; readonly activeWhen?: ExprNode } = {},
  ): CompiledRule {
    return {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.blocked',
      expr,
      gate: {
        hard: options.hard ?? true,
        items: [{ itemId: 'i1', messageKey: 'gate.item', expr: itemExpr }],
        ...(options.activeWhen === undefined ? {} : { activeWhen: options.activeWhen }),
      },
    };
  }

  it('names the failing item of a blocked gate', () => {
    const compiled = schema(FIELDS, [gateRuleWith(TRUE, FALSE)]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(state.gates.map((gate) => gate.outcome)).toEqual(['BLOCKED']);
    expect(state.blockers).toEqual([
      { kind: 'gate', gateId: 'r_gate', itemId: 'i1', messageKey: 'gate.item' },
    ]);
    expect(state.ready).toBe(false);
  });

  it('states an undecided gate item as an open question, not as a decided cause', () => {
    const compiled = schema(
      [{ fieldId: 'f_n', primitive: 'integer', control: 'integer' }],
      [
        gateRuleWith(TRUE, {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: 'f_n' },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        }),
      ],
    );
    const input = { values: {}, overlay: OVERLAY };
    const state = describeFormState(compiled, input, {});
    // The gate surface keeps its four-value answer: `evaluateGate` has no undecided arm.
    expect(state.gates[0]?.outcome).toBe('BLOCKED');
    const evaluated = evaluateGate(compiled, input, {});
    expect(evaluated.hasGate && evaluated.outcome).toBe('BLOCKED');
    // Readiness says what is true of the respondent: nothing was decided against the record.
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([{ kind: 'gate', gateId: 'r_gate', itemId: 'i1' }]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('states an undecided gate expression once, with no item to name', () => {
    const compiled = schema(
      [{ fieldId: 'f_n', primitive: 'integer', control: 'integer' }],
      [
        gateRuleWith(
          {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'path', path: 'f_n' },
              { kind: 'literal', domain: 'integer', value: 0 },
            ],
          },
          TRUE,
        ),
      ],
    );
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY }, {});
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([{ kind: 'gate', gateId: 'r_gate' }]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('does not block on a gate its condition switched off', () => {
    const compiled = schema(FIELDS, [gateRuleWith(TRUE, FALSE, { activeWhen: FALSE })]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(state.gates.map((gate) => [gate.outcome, gate.items.length])).toEqual([['INACTIVE', 0]]);
    expect(state.blockers).toEqual([]);
    expect(state.ready).toBe(true);
  });

  it('defers rather than blocks a server-tier gate', () => {
    const deferred: CompiledRule = {
      ...gateRuleWith(TRUE, TRUE),
      evaluateOn: 'server',
    };
    const compiled = schema(FIELDS, [deferred]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(state.gates.map((gate) => gate.outcome)).toEqual(['DEFERRED']);
    expect(state.ready).toBe(true);
    expect(state.hasDeferredChecks).toBe(true);
  });

  it('keeps a deferred item out of blockers when the gate itself fails', () => {
    const compiled = schema(FIELDS, [gateRuleWith(FALSE, { kind: 'path', path: 'f_name' })]);
    const state = describeFormState(compiled, {
      values: { f_name: 'Ada' },
      overlay: OVERLAY,
      redacted: [{ fieldId: 'f_name' }],
    });
    expect(state.gates[0]?.items.map((item) => item.status)).toEqual(['DEFERRED']);
    expect(state.gates[0]?.outcome).toBe('BLOCKED');
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_gate', messageKey: 'gate.blocked' },
    ]);
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.ready).toBe(false);
  });
});

describe('container visibility', () => {
  it('hides the members of a record the overlay hides', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [{ fieldId: 'f_child', primitive: 'string' }],
        },
      ],
      [],
    );
    const state = describeFormState(compiled, {
      values: { f_record: { f_child: 'MARKER-hidden-child' } },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_record', access: 'hidden' }],
      },
    });
    const child = state.fields.find((field) => field.fieldId === 'f_child');
    expect(child?.visible).toBe(false);
    expect(child?.value.kind).toBe('withheld');
    expect(JSON.stringify(state)).not.toContain('MARKER-hidden-child');
  });
});
