import { describe, expect, it, vi } from 'vitest';
import {
  createEngine,
  describeFormState,
  deriveFormState,
  evaluateForm,
  isFiring,
  unreachableBranchOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  FormFieldState,
} from '@azx-pbc/axiom-runtime';
import { RecordReader } from '../eval/reader.js';

/**
 * The derived form state of one evaluation: readiness that is not the report's status,
 * withheld values that never surface, the `empty()` tri-state and the per-row facts a
 * row-scoped rule decides.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const stringLiteral = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const integerLiteral = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (op: '==' | '!=' | '>=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});
const itPath = (name: string): ExprNode => ({ kind: 'path', path: `$it.${name}` });

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: 'test_form_state', schemaVersion: 1, exprVersion: 1, fields, rules };
}

function validate(
  ruleId: string,
  fieldId: string,
  expr: ExprNode,
  severity: 'block' | 'warn' = 'block',
  evaluateOn: 'client' | 'server' = 'client',
): CompiledRule {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity,
    evaluateOn,
    messageKey: `validate.${ruleId}`,
    expr,
  };
}

function required(ruleId: string, fieldId: string, expr: ExprNode = TRUE): CompiledRule {
  return { ruleId, kind: 'required', scope: 'field', fieldId, evaluateOn: 'client', expr };
}

function visible(ruleId: string, fieldId: string, expr: ExprNode): CompiledRule {
  return { ruleId, kind: 'visible', scope: 'field', fieldId, evaluateOn: 'client', expr };
}

function enabled(ruleId: string, fieldId: string, expr: ExprNode): CompiledRule {
  return { ruleId, kind: 'enabled', scope: 'field', fieldId, evaluateOn: 'client', expr };
}

/** One branch-kind rule whose expression is the literal boolean it states. */
function branchRule(kind: 'visible' | 'required' | 'enabled', value: boolean): CompiledRule {
  const expr: ExprNode = { kind: 'literal', domain: 'boolean', value };
  const ruleId = `r_${kind}`;
  switch (kind) {
    case 'visible':
      return visible(ruleId, 'f_target', expr);
    case 'required':
      return required(ruleId, 'f_target', expr);
    case 'enabled':
      return enabled(ruleId, 'f_target', expr);
    default:
      throw new Error(`not a branch kind: ${String(kind)}`);
  }
}

function screen(ruleId: string, expr: ExprNode): CompiledRule {
  return {
    ruleId,
    kind: 'screen',
    scope: 'record',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: `screen.${ruleId}`,
    expr,
  };
}

function itemRule(
  ruleId: string,
  kind: 'required' | 'enabled' | 'validate',
  targetFieldId: string,
  expr: ExprNode,
  evaluateOn: 'client' | 'server' = 'client',
): CompiledRule {
  const base = {
    ruleId,
    scope: 'item' as const,
    fieldId: 'f_rows',
    targetFieldId,
    evaluateOn,
    expr,
  };
  switch (kind) {
    case 'required':
      return { ...base, kind };
    case 'enabled':
      return { ...base, kind };
    case 'validate':
      return { ...base, kind, severity: 'block', messageKey: `validate.${ruleId}` };
  }
}

const OPTIONAL_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
  { fieldId: 'f_optional', primitive: 'string', control: 'text' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  { fieldId: 'f_masked', primitive: 'string', control: 'text' },
  { fieldId: 'f_other', primitive: 'string', control: 'text' },
];

const OVERLAY: AccessOverlay = {
  accessVersion: 3,
  defaultAccess: 'read_only',
  rules: [
    { kind: 'exact', match: 'f_name', access: 'read_write' },
    { kind: 'exact', match: 'f_optional', access: 'read_write' },
    { kind: 'exact', match: 'f_secret', access: 'write_only' },
    { kind: 'exact', match: 'f_masked', access: 'masked' },
    { kind: 'exact', match: 'f_other', access: 'read_write' },
  ],
};

function fieldOf(fields: readonly FormFieldState[], fieldId: string): FormFieldState {
  const found = fields.find((field) => field.fieldId === fieldId);
  if (found === undefined) throw new Error(`the derived state carries no ${fieldId}`);
  return found;
}

describe('describeFormState and deriveFormState', () => {
  it('describeFormState equals deriveFormState over the same evaluateForm snapshot', () => {
    const compiled = schema(OPTIONAL_FIELDS, [required('r_name', 'f_name')]);
    const input = { values: { f_name: 'Ada' }, overlay: OVERLAY };
    expect(describeFormState(compiled, input)).toEqual(
      deriveFormState(compiled, evaluateForm(compiled, input)),
    );
  });

  it('reads each field from the frozen slice', () => {
    // A description derives from the report and the submitted record; it must not touch the
    // evaluated reader again, which is what keeps a 500-field derivation from re-reading the
    // record once per field.
    const fields: CompiledField[] = Array.from({ length: 500 }, (_, index) => ({
      fieldId: `f_${String(index)}`,
      primitive: 'string',
      control: 'text',
    }));
    const compiled = schema(fields);
    const snapshot = evaluateForm(compiled, { values: { f_0: 'x' } });
    const spy = vi.spyOn(RecordReader.prototype, 'read');
    try {
      const state = deriveFormState(compiled, snapshot);
      expect(state.fields).toHaveLength(500);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('readiness', () => {
  it('is ready when a conditional visible rule hides an optional field and report.status is FAIL', () => {
    const compiled = schema(OPTIONAL_FIELDS, [
      visible('r_hide_optional', 'f_optional', FALSE),
      validate('r_optional_check', 'f_optional', FALSE),
    ]);
    const state = describeFormState(compiled, {
      values: { f_optional: 'anything' },
      overlay: OVERLAY,
    });
    expect(state.report.status).toBe('FAIL');
    expect(fieldOf(state.fields, 'f_optional').visible).toBe(false);
    // A hidden field's failure is not something the caller can fix, so it does not block.
    expect(state.blockers).toEqual([]);
    expect(state.ready).toBe(true);
  });

  it('names a visible missing required field as a blocker', () => {
    const compiled = schema(OPTIONAL_FIELDS, [required('r_name', 'f_name')]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(fieldOf(state.fields, 'f_name').missingRequired).toBe('missing');
    expect(state.ready).toBe(false);
    expect(state.blockers).toEqual([{ kind: 'required', fieldId: 'f_name' }]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('is not ready for a block screen failure', () => {
    const compiled = schema(OPTIONAL_FIELDS, [screen('r_screen', FALSE)]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(state.screens).toEqual([
      {
        screenId: 'r_screen',
        severity: 'block',
        messageKey: 'screen.r_screen',
        outcome: 'SCREEN_FAIL',
        reasons: [],
      },
    ]);
    expect(state.ready).toBe(false);
    // A screen is not a gate item, but it is still a decided refusal, so the verdict names it:
    // `[ENGINE-7.1.5]` promises the blockers state every cause of `BLOCKED`.
    expect(state.blockers).toEqual([
      {
        kind: 'screen',
        screenId: 'r_screen',
        outcome: 'SCREEN_FAIL',
        messageKey: 'screen.r_screen',
        reasons: [],
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('is ready with an optional offline DEFERRED field', () => {
    const compiled = schema(OPTIONAL_FIELDS, [
      validate(
        'r_optional_server',
        'f_optional',
        { kind: 'literal', domain: 'boolean', value: true },
        'block',
        'server',
      ),
    ]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(fieldOf(state.fields, 'f_optional').messages[0]?.status).toBe('DEFERRED');
    expect(state.ready).toBe(true);
    expect(state.hasDeferredChecks).toBe(true);
  });

  it('is not ready for a visible block validation failure, and names the field', () => {
    const compiled = schema(OPTIONAL_FIELDS, [validate('r_name', 'f_name', FALSE)]);
    const state = describeFormState(compiled, { values: { f_name: 'Ada' }, overlay: OVERLAY });
    expect(state.ready).toBe(false);
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_name', fieldId: 'f_name', messageKey: 'validate.r_name' },
    ]);
  });

  it('is not ready for a record-scope block failure that names no field', () => {
    // A record-scope validation is about the record, not one control, so it has no field to
    // attach to and must still refuse readiness.
    const compiled = schema(OPTIONAL_FIELDS, [
      {
        ruleId: 'r_record',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.record',
        expr: FALSE,
      },
    ]);
    const state = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(state.ready).toBe(false);
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_record', messageKey: 'validate.record' },
    ]);
  });
});

describe('missingRequired', () => {
  it('reports missingRequired as missing, satisfied, undetermined or deferred', () => {
    const compiled = schema(OPTIONAL_FIELDS, [
      required('r_name', 'f_name'),
      required('r_secret', 'f_secret'),
    ]);
    const absent = describeFormState(compiled, { values: {}, overlay: OVERLAY });
    expect(fieldOf(absent.fields, 'f_name').missingRequired).toBe('missing');

    const empty = describeFormState(compiled, { values: { f_name: '' }, overlay: OVERLAY });
    // `empty('')` is false: an empty string was entered, so the requirement is satisfied.
    expect(fieldOf(empty.fields, 'f_name').missingRequired).toBe('satisfied');

    const nulled = describeFormState(compiled, { values: { f_name: null }, overlay: OVERLAY });
    expect(fieldOf(nulled.fields, 'f_name').missingRequired).toBe('missing');

    // A stored `write_only` value is present even though this device may not read it.
    const stored = describeFormState(compiled, {
      values: { f_secret: 'stored-secret' },
      overlay: OVERLAY,
    });
    expect(fieldOf(stored.fields, 'f_secret').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(fieldOf(stored.fields, 'f_secret').missingRequired).toBe('satisfied');

    const redacted = describeFormState(compiled, {
      values: { f_name: 'Ada', f_secret: 'stored-secret' },
      overlay: OVERLAY,
      redacted: [{ fieldId: 'f_name' }],
    });
    // The server holds the value, so the requirement is the server's to enforce: a handoff,
    // not an open question the respondent can answer (`ACCESS-3.1.2`).
    expect(fieldOf(redacted.fields, 'f_name').missingRequired).toBe('deferred');
    expect({ blockers: redacted.blockers, checks: redacted.undeterminedChecks }).toEqual({
      blockers: [],
      checks: [],
    });
    expect(redacted.ready).toBe(true);
  });

  it('carries a redacted container’s deferred presence to a required member', () => {
    const compiled = schema(
      [
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [{ fieldId: 'f_child', primitive: 'string' }],
        },
      ],
      [required('r_child', 'f_child')],
    );
    const state = describeFormState(compiled, {
      values: { f_record: { f_child: 'server-held' } },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      redacted: [{ fieldId: 'f_record' }],
    });
    expect(fieldOf(state.fields, 'f_child').missingRequired).toBe('deferred');
    expect(state.ready).toBe(true);
  });

  it('skips a requirement whose condition reads a value it may not see', () => {
    const compiled = schema(OPTIONAL_FIELDS, [
      required('r_name', 'f_name', { kind: 'path', path: 'f_masked' }),
    ]);
    const state = describeFormState(compiled, {
      values: { f_masked: 'stored' },
      overlay: OVERLAY,
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_name')?.status).toBe('UNKNOWN');
    // The condition's only undecided cause is a read this device may never perform, so whether
    // `f_name` is required cannot be settled by the respondent and holds nobody to it
    // (`RULES-2.1.1`). The report keeps stating the rule `UNKNOWN`.
    expect(fieldOf(state.fields, 'f_name').missingRequired).toBe('satisfied');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps a requirement open when its condition read an unfilled input', () => {
    const compiled = schema(OPTIONAL_FIELDS, [
      required('r_name', 'f_name', {
        kind: 'and',
        args: [
          { kind: 'path', path: 'f_masked' },
          { kind: 'path', path: 'f_other' },
        ],
      }),
    ]);
    const state = describeFormState(compiled, {
      values: { f_masked: 'stored' },
      overlay: OVERLAY,
    });
    // `f_other` is readable and holds nothing, so the respondent can still settle whether the
    // requirement applies: an undecided check, not a skipped one (`RULES-2.1.1`).
    expect(fieldOf(state.fields, 'f_name').missingRequired).toBe('undetermined');
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'required',
      fieldId: 'f_name',
    });
    expect(state.verdict).toBe('UNDETERMINED');
  });
});

describe('delivery', () => {
  it('never spells a withheld value in JSON.stringify(state)', () => {
    const compiled = schema(OPTIONAL_FIELDS);
    const state = describeFormState(compiled, {
      values: {
        f_secret: 'MARKER-write-only',
        f_masked: 'MARKER-masked',
      },
      overlay: OVERLAY,
    });
    const serialised = JSON.stringify(state);
    expect(serialised).not.toContain('MARKER-write-only');
    expect(serialised).not.toContain('MARKER-masked');
  });

  it('a stored write_only field is fillable', () => {
    const compiled = schema(OPTIONAL_FIELDS);
    const state = describeFormState(compiled, {
      values: { f_secret: 'stored-secret' },
      overlay: OVERLAY,
    });
    const secret = fieldOf(state.fields, 'f_secret');
    expect(secret.writable).toBe(true);
    expect(secret.enabled).toBe(true);
    expect(secret.fillable).toBe(true);
    expect(secret.value.kind).toBe('withheld');
  });

  it('separates a stored write_only value from a genuinely empty one', () => {
    const compiled = schema(OPTIONAL_FIELDS);
    // The record holds nothing here, so the value state is `absent`: a host paints the control
    // the reader can fill and marks it required. A stored value stays withheld, and the access
    // state is the reason the device reads.
    const empty = fieldOf(
      describeFormState(compiled, { values: {}, overlay: OVERLAY }).fields,
      'f_secret',
    );
    expect(empty.value).toEqual({ kind: 'absent' });
    expect(empty.fillable).toBe(true);

    const nullValue = fieldOf(
      describeFormState(compiled, { values: { f_secret: null }, overlay: OVERLAY }).fields,
      'f_secret',
    );
    // The authored empty value carries no stored secret to withhold. It is the same fillable
    // gap as an absent value, with its wire `null` preserved for the control and readiness.
    expect(nullValue.value).toEqual({ kind: 'value', value: null });
    expect(nullValue.fillable).toBe(true);

    const stored = fieldOf(
      describeFormState(compiled, { values: { f_secret: 'stored' }, overlay: OVERLAY }).fields,
      'f_secret',
    );
    expect(stored.value).toEqual({ kind: 'withheld', reason: 'write_only' });

    // A session write is the one `write_only` state the device reads back.
    const written = fieldOf(
      describeFormState(compiled, {
        values: { f_secret: 'mine' },
        overlay: OVERLAY,
        sessionWrites: [{ fieldId: 'f_secret' }],
      }).fields,
      'f_secret',
    );
    expect(written.value).toEqual({ kind: 'value', value: 'mine' });
  });

  it('names the access state a value is withheld by, beside a server redaction', () => {
    const compiled = schema(OPTIONAL_FIELDS);
    const state = describeFormState(compiled, {
      values: { f_secret: 'stored', f_masked: 'held' },
      overlay: OVERLAY,
      redacted: [{ fieldId: 'f_secret' }, { fieldId: 'f_masked' }],
    });
    // The presence metadata says the server holds each value; the reason a caller paints says
    // which access state withholds it, so a mask is never reported as a redaction.
    expect(fieldOf(state.fields, 'f_secret').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
    expect(fieldOf(state.fields, 'f_masked').value).toEqual({
      kind: 'withheld',
      reason: 'masked',
    });
  });

  it('uses a writer-produced value for required presence when none was submitted', () => {
    const compiled = schema(
      [{ fieldId: 'f_total', primitive: 'integer' }],
      [
        required('r_total_required', 'f_total'),
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: integerLiteral(7),
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: {},
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    });
    const total = fieldOf(state.fields, 'f_total');
    // A writer is the sole authority for the value it owns, so the binding reads the written
    // value rather than the absent submission beside it.
    expect(total.value).toEqual({ kind: 'value', value: 7 });
    expect(total.computation).toEqual({ kind: 'value', value: 7 });
    expect(total.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
  });

  it('keeps a stored value when a computed default’s override is unreadable', () => {
    const compiled = schema(
      [
        { fieldId: 'f_total', primitive: 'integer' },
        {
          fieldId: 'f_override',
          primitive: 'record',
          fields: [{ fieldId: 'f_override_reason', primitive: 'string' }],
        },
      ],
      [
        required('r_total_required', 'f_total'),
        {
          ruleId: 'r_total_default',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_total',
          overrideFieldId: 'f_override',
          evaluateOn: 'client',
          expr: integerLiteral(7),
        },
      ],
    );
    const state = describeFormState(compiled, {
      values: { f_total: 9, f_override: { f_override_reason: 'REVIEW' } },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_override', access: 'write_only' }],
      },
    });
    const total = fieldOf(state.fields, 'f_total');
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_total_default')?.status).toBe(
      'UNKNOWN',
    );
    // The unreadable override leaves the default unapplied; it does not take ownership of
    // the stored value away from the record.
    expect(total.value).toEqual({ kind: 'value', value: 9 });
    expect(total.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
  });

  it('refuses to fill a computed field or a signature', () => {
    const fields: readonly CompiledField[] = [
      ...OPTIONAL_FIELDS,
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_signature', primitive: 'signature_ref', control: 'signature_capture' },
    ];
    const compiled = schema(fields, [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: integerLiteral(1),
      },
    ]);
    const state = describeFormState(compiled, {
      values: {},
      overlay: {
        ...OVERLAY,
        rules: [
          ...OVERLAY.rules,
          { kind: 'exact', match: 'f_total', access: 'read_write' },
          { kind: 'exact', match: 'f_signature', access: 'read_write' },
        ],
      },
    });
    expect(fieldOf(state.fields, 'f_total').systemComputed).toBe(true);
    expect(fieldOf(state.fields, 'f_total').fillable).toBe(false);
    expect(fieldOf(state.fields, 'f_signature').fillable).toBe(false);
  });

  it('catches a hallucinated option code as invalidValue', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_choice',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'A', labelKey: 'option.a' },
          { code: 'B', labelKey: 'option.b' },
        ],
      },
    ];
    const compiled = schema(fields);
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: [{ kind: 'exact', match: 'f_choice', access: 'read_write' }],
    };
    expect(
      fieldOf(
        describeFormState(compiled, { values: { f_choice: 'A' }, overlay }).fields,
        'f_choice',
      ).invalidValue,
    ).toBeUndefined();
    expect(
      fieldOf(
        describeFormState(compiled, { values: { f_choice: 'ZZZ' }, overlay }).fields,
        'f_choice',
      ).invalidValue,
    ).toBe('ZZZ');
  });

  it('catches a hallucinated code in an option-bounded array', () => {
    const compiled = schema([
      {
        fieldId: 'f_choices',
        primitive: 'array',
        items: { primitive: 'string' },
        control: 'multiselect',
        options: [
          { code: 'A', labelKey: 'option.a' },
          { code: 'B', labelKey: 'option.b' },
        ],
      },
    ]);
    const input = {
      values: { f_choices: ['A', 'ZZZ'] },
      overlay: { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] },
    };
    expect(fieldOf(describeFormState(compiled, input).fields, 'f_choices').invalidValue).toBe(
      'ZZZ',
    );
  });

  it('cascades a hidden record to the members it holds', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [
          { fieldId: 'f_child', primitive: 'string' },
          {
            fieldId: 'f_inner',
            primitive: 'record',
            fields: [{ fieldId: 'f_deep', primitive: 'string' }],
          },
        ],
      },
    ];
    const compiled = schema(fields, [visible('r_hide', 'f_record', FALSE)]);
    const state = describeFormState(compiled, {
      values: { f_record: { f_child: 'a', f_inner: { f_deep: 'b' } } },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    });
    expect(fieldOf(state.fields, 'f_record').visible).toBe(false);
    expect(fieldOf(state.fields, 'f_child').visible).toBe(false);
    expect(fieldOf(state.fields, 'f_deep').visible).toBe(false);
  });
});

describe('row addressing and per-row facts', () => {
  const ROW_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_override',
          primitive: 'record',
          fields: [{ fieldId: 'f_override_reason', primitive: 'string' }],
        },
      ],
    },
    { fieldId: 'f_values', primitive: 'array', items: { primitive: 'string' } },
    {
      fieldId: 'f_bare_rows',
      primitive: 'array',
      fields: [{ fieldId: 'f_bare', primitive: 'string' }],
    },
  ];

  /** A record inside a row, so a member's value lives in the row's own cell. */
  const NESTED_MEMBER_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [{ fieldId: 'f_inner_note', primitive: 'string', control: 'text' }],
        },
      ],
    },
  ];

  const ROW_OVERLAY: AccessOverlay = {
    accessVersion: 2,
    defaultAccess: 'read_only',
    rules: [
      { kind: 'exact', match: 'f_rows', access: 'read_write' },
      { kind: 'exact', match: 'f_row_key', access: 'read_write' },
      { kind: 'exact', match: 'f_qty', access: 'read_write' },
      { kind: 'exact', match: 'f_note', access: 'read_write' },
      { kind: 'exact', match: 'f_box', access: 'read_write' },
      { kind: 'exact', match: 'f_inner_note', access: 'read_write' },
    ],
  };

  it('addresses natural rows by their wire key and refuses an unsupported identity', () => {
    const compiled = schema(ROW_FIELDS);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_qty: 1 },
          { f_row_key: 'r2', f_qty: 2 },
        ],
        f_values: ['a', 'b'],
        f_bare_rows: [{ f_bare: 'x' }],
      },
      overlay: ROW_OVERLAY,
    });
    const rows = fieldOf(state.fields, 'f_rows');
    expect(rows.rowAddressing).toBe('natural');
    expect(rows.addressableRows).toEqual(['r1', 'r2']);
    expect(fieldOf(state.fields, 'f_values').rowAddressing).toBe('value');
    expect(fieldOf(state.fields, 'f_values').addressableRows).toEqual(['a', 'b']);
    expect(fieldOf(state.fields, 'f_bare_rows').rowAddressing).toBe('unsupported');
    expect(fieldOf(state.fields, 'f_bare_rows').addressableRows).toEqual([]);
  });

  it('reports per-row required, enabled and cell errors, and folds them into readiness', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_qty_required', 'required', 'f_qty', TRUE),
      itemRule(
        'r_note_enabled',
        'enabled',
        'f_note',
        compare('==', itPath('f_qty'), integerLiteral(1)),
      ),
      itemRule(
        'r_note_check',
        'validate',
        'f_note',
        compare('!=', itPath('f_note'), stringLiteral('bad')),
      ),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [{ f_row_key: 'r1', f_qty: 1, f_note: 'bad' }, { f_row_key: 'r2' }],
      },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    const note = fieldOf(state.fields, 'f_note');
    expect(qty.rows?.map((row) => [row.rowKey, row.required, row.missingRequired])).toEqual([
      ['r1', true, 'satisfied'],
      ['r2', true, 'missing'],
    ]);
    // The row's own value is exposed, so a member is not misread as absent just because its
    // value lives once per row rather than at a field-level path.
    expect(qty.rows?.[0]?.value).toEqual({ kind: 'value', value: 1 });
    expect(qty.rows?.[1]?.value).toEqual({ kind: 'absent' });
    expect(fieldOf(state.fields, 'f_rows').rows?.[0]?.value).toEqual({
      kind: 'value',
      value: { f_row_key: 'r1', f_qty: 1, f_note: 'bad' },
    });
    expect(note.rows?.map((row) => [row.rowKey, row.enabled])).toEqual([
      ['r1', true],
      ['r2', false],
    ]);
    expect(note.rows?.[0]?.messages).toEqual([
      {
        ruleId: 'r_note_check',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.r_note_check',
      },
    ]);
    expect(state.ready).toBe(false);
    expect(state.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_note_check',
      fieldId: 'f_note',
      rowKey: 'r1',
      messageKey: 'validate.r_note_check',
    });
  });

  it('attaches a row-wide violation to the array field and its row key', () => {
    const rowWide: CompiledRule = {
      ruleId: 'r_row_total',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row_total',
      expr: compare('==', itPath('f_qty'), integerLiteral(9)),
    };
    const compiled = schema(ROW_FIELDS, [rowWide]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }] },
      overlay: ROW_OVERLAY,
    });
    expect(fieldOf(state.fields, 'f_rows').rows?.[0]?.messages).toEqual([
      {
        ruleId: 'r_row_total',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.row_total',
      },
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_total',
        fieldId: 'f_rows',
        rowKey: 'r1',
        messageKey: 'validate.row_total',
      },
    ]);
    expect(state.ready).toBe(false);
  });

  it('is ready with no rows, and an offline DEFERRED row does not block', () => {
    const emptyCompiled = schema(ROW_FIELDS, [
      itemRule('r_note_check', 'validate', 'f_note', TRUE),
    ]);
    const empty = describeFormState(emptyCompiled, {
      values: { f_rows: [] },
      overlay: ROW_OVERLAY,
    });
    expect(empty.ready).toBe(true);
    expect(empty.hasDeferredChecks).toBe(false);

    const compiled = schema(ROW_FIELDS, [
      itemRule('r_note_server', 'validate', 'f_note', TRUE, 'server'),
    ]);
    const deferred = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }] },
      overlay: ROW_OVERLAY,
    });
    expect(fieldOf(deferred.fields, 'f_note').rows?.[0]?.messages[0]?.status).toBe('DEFERRED');
    expect(deferred.ready).toBe(true);
    expect(deferred.hasDeferredChecks).toBe(true);
  });

  it('uses an item writer-produced value for a required row member', () => {
    const compiled = schema(ROW_FIELDS, [
      {
        ruleId: 'r_qty_computed',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        evaluateOn: 'client',
        expr: integerLiteral(7),
      },
      itemRule('r_qty_required', 'required', 'f_qty', TRUE),
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1' }] },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    // The writer owns the cell, so the row states the value it produced — the same answer the
    // report gives — and the requirement is satisfied by it (`[ENGINE-3.1.2]`).
    expect(qty.rows?.map((row) => [row.value, row.missingRequired])).toEqual([
      [{ kind: 'value', value: 7 }, 'satisfied'],
    ]);
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_qty_computed')?.value).toBe(7);
    expect(qty.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
  });

  it('keeps a row’s stored value when its item default is server-deferred', () => {
    const compiled = schema(ROW_FIELDS, [
      {
        ruleId: 'r_qty_default',
        kind: 'defaultCompute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        overrideFieldId: 'f_override',
        evaluateOn: 'server',
        expr: integerLiteral(7),
      },
      itemRule('r_qty_required', 'required', 'f_qty', TRUE),
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 9 }] },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(qty.rows?.map((row) => [row.value, row.missingRequired])).toEqual([
      [{ kind: 'value', value: 9 }, 'satisfied'],
    ]);
    expect(qty.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
    expect(state.hasDeferredChecks).toBe(true);
  });

  it('applies a field-scope required rule to every row and folds it up', () => {
    // `compile()` accepts a field-scope rule naming an array member whenever its expression
    // reads no member value, so the derivation must not answer it at a field path no row can
    // ever populate: the member's requirement is its rows' requirement.
    const compiled = schema(ROW_FIELDS, [required('r_qty_required', 'f_qty')]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }, { f_row_key: 'r2' }] },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(qty.required).toBe(true);
    expect(qty.missingRequired).toBe('missing');
    expect(qty.rows?.map((row) => [row.rowKey, row.required, row.missingRequired])).toEqual([
      ['r1', true, 'satisfied'],
      ['r2', true, 'missing'],
    ]);
    // The report agrees with the engine (the rule passes); only readiness refuses the record.
    expect(state.report.status).toBe('PASS');
    expect(state.ready).toBe(false);
  });

  it('folds a field-scope required member from rows that hold it, and from no rows', () => {
    const compiled = schema(ROW_FIELDS, [required('r_qty_required', 'f_qty')]);
    const holding = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }] },
      overlay: ROW_OVERLAY,
    });
    expect(fieldOf(holding.fields, 'f_qty').missingRequired).toBe('satisfied');
    expect(holding.ready).toBe(true);

    const empty = describeFormState(compiled, {
      values: { f_rows: [] },
      overlay: ROW_OVERLAY,
    });
    expect(fieldOf(empty.fields, 'f_qty').missingRequired).toBe('satisfied');
    expect(empty.ready).toBe(true);
  });

  it('applies a field-scope enabled rule to every row, so no control and refusal disagree', () => {
    const compiled = schema(ROW_FIELDS, [
      {
        ruleId: 'r_qty_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_qty',
        evaluateOn: 'client',
        expr: FALSE,
      },
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }] },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(qty.enabled).toBe(false);
    expect(qty.rows?.map((row) => [row.enabled, row.fillable])).toEqual([[false, false]]);
  });

  it('leaves a server-tier row requirement optional on this device, and a handoff', () => {
    // A row `required` condition the device never evaluates is `DEFERRED`, and `RULES-2.1.5` makes
    // a deferred requirement optional on the client: it is enforced on the server. The row states
    // no requirement here, and the record stays submittable because the handoff flag says so.
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_qty_required', 'required', 'f_qty', TRUE, 'server'),
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1' }] },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(qty.rows?.map((row) => [row.required, row.missingRequired])).toEqual([
      [false, 'satisfied'],
    ]);
    expect(qty.missingRequired).toBe('satisfied');
    // A server handoff is not a refusal: readiness waits on the server, it does not block.
    expect(state.ready).toBe(true);
    expect(state.hasDeferredChecks).toBe(true);
  });

  it('honours an assigned identity slice and leaves it unsupported without one', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rank',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_rank_item', primitive: 'string' }],
      },
    ];
    const compiled = schema(fields);
    const overlay: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
    const values = { f_rank: [{ f_rank_item: 'a' }, { f_rank_item: 'b' }] };
    const without = describeFormState(compiled, { values, overlay });
    expect(fieldOf(without.fields, 'f_rank').rowAddressing).toBe('unsupported');
    const withIdentity = describeFormState(
      compiled,
      { values, overlay },
      {},
      {
        identity: new Map([['f_rank', ['row_a', 'row_b']]]),
      },
    );
    expect(fieldOf(withIdentity.fields, 'f_rank').rowAddressing).toBe('assigned');
    expect(fieldOf(withIdentity.fields, 'f_rank').addressableRows).toEqual(['row_a', 'row_b']);
    // An id list that names a different number of rows than the record holds is a manifest this
    // array has outgrown, and pairing them would attach a stored id to the wrong element.
    const misaligned = describeFormState(
      compiled,
      { values, overlay },
      {},
      {
        identity: new Map([['f_rank', ['row_a']]]),
      },
    );
    expect(fieldOf(misaligned.fields, 'f_rank').rowAddressing).toBe('unsupported');
    expect(fieldOf(misaligned.fields, 'f_rank').addressableRows).toEqual([]);
  });

  it('states a member of a record inside a row once per row', () => {
    // `f_rows[] → f_box → f_inner_note` reads the row's cell, not a record path that traverses
    // the list: a readable member is present exactly where its row holds it.
    const compiled = schema(NESTED_MEMBER_FIELDS, [required('r_note_required', 'f_inner_note')]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [{ f_row_key: 'r1', f_box: { f_inner_note: 'note-1' } }, { f_row_key: 'r2' }],
      },
      overlay: ROW_OVERLAY,
    });
    const note = fieldOf(state.fields, 'f_inner_note');
    expect(note.rows?.map((row) => [row.rowKey, row.value, row.missingRequired])).toEqual([
      ['r1', { kind: 'value', value: 'note-1' }, 'satisfied'],
      ['r2', { kind: 'absent' }, 'missing'],
    ]);
    // The field's requirement is its rows': neither "always satisfied" nor "missing forever".
    expect(note.required).toBe(true);
    expect(note.missingRequired).toBe('missing');
    const box = fieldOf(state.fields, 'f_box');
    expect(box.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'value', value: { f_inner_note: 'note-1' } }],
      ['r2', { kind: 'absent' }],
    ]);
    const engine = createEngine(compiled, {
      input: {
        values: {
          f_rows: [{ f_row_key: 'r1', f_box: { f_inner_note: 'note-1' } }, { f_row_key: 'r2' }],
        },
        overlay: ROW_OVERLAY,
      },
      ports: {},
    });
    expect(engine.getField('f_inner_note', 'r1').value).toEqual({ kind: 'value', value: 'note-1' });
    expect(engine.getField('f_inner_note', 'r2').value).toEqual({ kind: 'absent' });
  });

  it('decides a per-row rule whose rows it may not name, and states no row entry', () => {
    // The natural key is withheld, so no row entry may name one. That is the identity's refusal
    // alone: the required rule still answers the row the record holds, and the member's own
    // per-row requirement stays unstated because stating it would name the key
    // (`[ACCESS-1.3.4]`).
    const compiled = schema(ROW_FIELDS, [itemRule('r_qty_required', 'required', 'f_qty', TRUE)]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }] },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_only',
        rules: [
          { kind: 'exact', match: 'f_rows', access: 'read_write' },
          { kind: 'exact', match: 'f_row_key', access: 'masked' },
          { kind: 'exact', match: 'f_qty', access: 'read_write' },
        ],
      },
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(qty.rows).toEqual([]);
    expect(qty.missingRequired).toBe('undetermined');
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      [undefined, 'PASS'],
    ]);
    expect(state.report.status).toBe('PASS');
  });

  it('still satisfies an empty addressed array vacuously', () => {
    // Zero rows from an array the engine addressed is a real answer, not an undecided one.
    const compiled = schema(ROW_FIELDS, [
      required('r_qty_required', 'f_qty'),
      itemRule('r_qty_row_required', 'required', 'f_qty', TRUE),
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [] },
      overlay: ROW_OVERLAY,
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(fieldOf(state.fields, 'f_rows').rowAddressing).toBe('natural');
    expect(qty.rows).toEqual([]);
    expect(qty.missingRequired).toBe('satisfied');
    expect(state.ready).toBe(true);
  });

  it('keeps a requirement undetermined when an assigned array has no identity', () => {
    // The array's rows cannot be addressed without a manifest, so a per-row requirement was
    // never decided: satisfied would claim an answer the session does not have.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rank',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_rank_item', primitive: 'string', control: 'text' }],
      },
    ];
    const compiled = schema(fields, [
      {
        ruleId: 'r_item_required',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_rank',
        targetFieldId: 'f_rank_item',
        evaluateOn: 'client',
        expr: TRUE,
      },
    ]);
    const state = describeFormState(compiled, {
      values: { f_rank: [{ f_rank_item: 'a' }] },
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
    });
    const item = fieldOf(state.fields, 'f_rank_item');
    expect(fieldOf(state.fields, 'f_rank').rowAddressing).toBe('unsupported');
    expect(item.rows).toEqual([]);
    expect(item.missingRequired).toBe('undetermined');
  });

  it('does not invent a requirement for a row it never had to decide', () => {
    const compiled = schema(ROW_FIELDS);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1' }] },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_only',
        rules: [
          { kind: 'exact', match: 'f_rows', access: 'read_write' },
          { kind: 'exact', match: 'f_row_key', access: 'masked' },
        ],
      },
    });
    const qty = fieldOf(state.fields, 'f_qty');
    expect(qty.rows).toEqual([]);
    expect(qty.required).toBe(false);
    expect(qty.missingRequired).toBe('satisfied');
  });

  it('keeps a readable nested member withheld beside a masked sibling in its record', () => {
    // A record travels as one payload, so a member the access answer withholds withholds the
    // record's delivery — the readable sibling is not delivered around it.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_box',
            primitive: 'record',
            fields: [
              { fieldId: 'f_inner_note', primitive: 'string', control: 'text' },
              { fieldId: 'f_inner_secret', primitive: 'string', control: 'text' },
            ],
          },
        ],
      },
    ];
    const state = describeFormState(schema(fields), {
      values: {
        f_rows: [
          {
            f_row_key: 'r1',
            f_box: { f_inner_note: 'READABLE', f_inner_secret: 'MARKER-nested-secret-9a3c' },
          },
        ],
      },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_inner_secret', access: 'masked' }],
      },
    });
    const note = fieldOf(state.fields, 'f_inner_note');
    expect(note.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'withheld', reason: 'hidden' }],
    ]);
    expect(JSON.stringify(state)).not.toContain('MARKER-nested-secret-9a3c');
    expect(JSON.stringify({ fields: state.fields })).not.toContain('READABLE');
  });
});

describe('the shared firing table', () => {
  it.each([
    { kind: 'visible', pass: true, fail: false },
    { kind: 'required', pass: true, fail: false },
    { kind: 'enabled', pass: true, fail: false },
    { kind: 'compute', pass: true, fail: false },
    { kind: 'defaultCompute', pass: true, fail: false },
    { kind: 'validate', pass: false, fail: true },
    { kind: 'gate', pass: false, fail: true },
    { kind: 'screen', pass: false, fail: true },
  ] as const)('$kind fires on PASS=$pass and FAIL=$fail', ({ kind, pass, fail }) => {
    expect(isFiring(kind, { kind: 'outcome', outcome: 'PASS' })).toBe(pass);
    expect(isFiring(kind, { kind: 'outcome', outcome: 'FAIL' })).toBe(fail);
  });

  it.each([
    // A screen states its own outcome, so a referral is a firing and a decided pass is not.
    { kind: 'screen', observation: { kind: 'screen', outcome: 'SCREEN_REFER' }, fires: true },
    { kind: 'screen', observation: { kind: 'screen', outcome: 'SCREEN_FAIL' }, fires: true },
    { kind: 'screen', observation: { kind: 'screen', outcome: 'SCREEN_PASS' }, fires: false },
    // A writer fires by producing a value, `null` included: it produced one.
    { kind: 'compute', observation: { kind: 'value', value: null }, fires: true },
    { kind: 'defaultCompute', observation: { kind: 'value', value: 'x' }, fires: true },
    // A check does not fire because it produced a value it never produces.
    { kind: 'validate', observation: { kind: 'value', value: 1 }, fires: false },
  ] as const)(
    '$kind fires on a $observation.kind observation: $fires',
    ({ kind, observation, fires }) => {
      expect(isFiring(kind, observation)).toBe(fires);
    },
  );

  it.each([
    { kind: 'required', value: true, unreachable: 'non_firing' },
    { kind: 'required', value: false, unreachable: 'firing' },
    { kind: 'visible', value: true, unreachable: 'non_firing' },
    { kind: 'visible', value: false, unreachable: 'firing' },
    { kind: 'enabled', value: true, unreachable: 'non_firing' },
    { kind: 'enabled', value: false, unreachable: 'firing' },
  ] as const)(
    'states the $unreachable branch of a $kind rule fixed to $value as unreachable',
    ({ kind, value, unreachable }) => {
      expect(unreachableBranchOf(branchRule(kind, value))).toBe(unreachable);
    },
  );

  it('reads a check the same way and states nothing for a composing kind', () => {
    // A check's outcome is its expression's answer too, so a literal fixes its branch; a writer,
    // gate or screen decides through more than its own expression and states no fixed branch.
    expect(unreachableBranchOf(validate('r_check', 'f_target', TRUE))).toBe('firing');
    expect(unreachableBranchOf(validate('r_check', 'f_target', FALSE))).toBe('non_firing');
    expect(unreachableBranchOf(screen('r_screen', TRUE))).toBeUndefined();
  });

  it('states no unreachable branch for a conditional expression', () => {
    // The branch is fixed only when the expression is: a condition can answer either way.
    expect(
      unreachableBranchOf(
        required('r_cond', 'f_target', compare('>=', integerLiteral(1), integerLiteral(0))),
      ),
    ).toBeUndefined();
  });
});
