import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  evaluateSubmission,
  exportSubmission,
  isRecord,
  parseRestrictedJson,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  FormState,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * The end-to-end submission path, through its public doors only.
 *
 * A host admits a record by one answer — `submissionVerdict` — and every test here states a
 * case where a second surface (`report.status`, a gate badge, a raw row result) could disagree
 * with it. The rule is one direction: no missing requirement, no undecided check, no hidden
 * failure, no unaddressable row and no withheld value may leave `SUBMIT` reachable, and no
 * hidden or withheld value may block or leak. `evaluateSubmission` supplies the boundary-parsed
 * record a backend would fold; the verdict is the fold.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

/** Compiles a document or fails loudly, so a fixture cannot silently become hand-built. */
function compileOrThrow(document: unknown): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`).join('\n'),
    );
  }
  return result.schema;
}

function fieldOf(state: FormState, fieldId: string) {
  const field = state.fields.find((entry) => entry.fieldId === fieldId);
  if (field === undefined) throw new Error(`the form has no field ${fieldId}`);
  return field;
}

/** The request-assessment corpus document, compiled by the same compiler the app uses. */
function requestAssessment(): CompiledSchema {
  const repoRoot = nodePath.resolve(import.meta.dirname, '../../../..');
  const source = readFileSync(
    nodePath.join(repoRoot, 'spec/corpus/business-process/request-assessment/schema.json'),
    'utf8',
  );
  return compileOrThrow(JSON.parse(source));
}

/** One member of a JSON document, narrowed rather than asserted. */
function recordAt(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be an object`);
  return value;
}

/** The vector record for a corpus fixture, read through the restricted JSON profile. */
function vectorValues(name: string): Readonly<Record<string, unknown>> {
  const repoRoot = nodePath.resolve(import.meta.dirname, '../../../..');
  const parsed: unknown = parseRestrictedJson(
    readFileSync(
      nodePath.join(repoRoot, `spec/corpus/business-process/${name}/vector.json`),
      'utf8',
    ),
  );
  return recordAt(recordAt(recordAt(parsed, 'vector')['input'], '$.input')['values'], '$.values');
}

/* ---------------------------------------------------------------------------------------
 * Required declarations, compiled: a value that is absent blocks; a falsy value is a value.
 * ------------------------------------------------------------------------------------- */

function requiredValuesSchema(): CompiledSchema {
  return compileOrThrow({
    schemaId: 's_submission_required_values',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_text',
        primitive: 'string',
        control: 'text',
        required: true,
        requiredMessageKey: 'm_req',
      },
      {
        fieldId: 'f_flag',
        primitive: 'boolean',
        control: 'checkbox',
        required: true,
        requiredMessageKey: 'm_req',
      },
      {
        fieldId: 'f_count',
        primitive: 'integer',
        control: 'integer',
        required: true,
        requiredMessageKey: 'm_req',
      },
      {
        fieldId: 'f_list',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'string' },
        options: [{ code: 'a', labelKey: 'o.a' }],
        required: true,
        requiredMessageKey: 'm_req',
      },
      {
        fieldId: 'f_box',
        primitive: 'record',
        required: true,
        requiredMessageKey: 'm_req',
        fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'text' }],
      },
    ],
    messages: { m_req: { en: 'Required.' }, 'o.a': { en: 'A' } },
  });
}

const ALL_VALUES = {
  f_text: 'filled',
  f_flag: true,
  f_count: 1,
  f_list: ['a'],
  f_box: { f_inner: 'x' },
} as const;

describe('no required value can be submitted', () => {
  it('refuses an absent record through evaluateSubmission and the one verdict', () => {
    const compiled = requiredValuesSchema();
    const outcome = evaluateSubmission(compiled, { values: {} });
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
    // The report alone does not admit: an absent value is a pass for the rule that fires on
    // presence, so a host folding `report.status` would still submit. The verdict refuses.
    expect(outcome.report.status).toBe('PASS');
    const verdict = submissionVerdict(compiled, { values: {} }, {});
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(
      verdict.form.blockers
        .map((blocker) => (blocker.kind === 'required' ? blocker.fieldId : blocker.kind))
        .sort(),
    ).toEqual(['f_box', 'f_count', 'f_flag', 'f_list', 'f_text']);
  });

  it.each([
    ['text', { f_text: '' }],
    ['boolean', { f_flag: false }],
    ['integer', { f_count: 0 }],
    ['array', { f_list: [] }],
    ['record', { f_box: {} }],
  ] as const)('treats an empty %s as a value, not a gap', (_name, override) => {
    const compiled = requiredValuesSchema();
    const values = { ...ALL_VALUES, ...override };
    const verdict = submissionVerdict(compiled, { values }, {});
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.form.blockers).toEqual([]);
    expect(verdict.values[Object.keys(override)[0] ?? '']).toEqual(Object.values(override)[0]);
  });

  it('refuses a row that omits an item-scoped requirement, naming the row', () => {
    const compiled = compileOrThrow({
      schemaId: 's_submission_item_required',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
          ],
        },
      ],
      messages: { m_amount: { en: 'Amount required.' } },
      rules: [
        {
          ruleId: 'r_amount_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_amount',
          evaluateOn: 'client',
          messageKey: 'm_amount',
          expr: 'true',
        },
      ],
    });
    const values = {
      f_rows: [{ f_key: 'r1', f_amount: '10' }, { f_key: 'r2' }],
    };
    const verdict = submissionVerdict(compiled, { values }, {});
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toEqual([
      {
        kind: 'required',
        fieldId: 'f_amount',
        rowKey: 'r2',
        rowName: 'r2',
        messageKey: 'm_amount',
      },
    ]);
  });

  it('skips a field-scope requirement whose condition it may not read', () => {
    const compiled = compileOrThrow({
      schemaId: 's_submission_field_condition',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
      messages: { m_qty: { en: 'Qty required.' } },
      rules: [
        {
          ruleId: 'r_qty_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_qty',
          evaluateOn: 'client',
          messageKey: 'm_qty',
          expr: 'f_secret == "open"',
        },
      ],
    });
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const verdict = submissionVerdict(
      compiled,
      { values: { f_qty: 1, f_secret: 'open' }, overlay },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    // The condition's only undecided cause is a read this device may never make, so no respondent
    // action decides whether the field is required. Readiness skips the check, the report still
    // states the rule `UNKNOWN`, and the submission is not held back (`RULES-2.1.1`).
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.form.undeterminedChecks).toEqual([]);
    expect(verdict.report.rules.find((rule) => rule.ruleId === 'r_qty_required')?.status).toBe(
      'UNKNOWN',
    );
  });

  it('keeps a field-scope requirement open when its condition read an unfilled input', () => {
    const compiled = compileOrThrow({
      schemaId: 's_submission_field_condition_unfilled',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_other', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
      messages: { m_qty: { en: 'Qty required.' } },
      rules: [
        {
          ruleId: 'r_qty_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_qty',
          evaluateOn: 'client',
          messageKey: 'm_qty',
          // One operand is refused and the other is a readable input nobody filled, so the
          // refusal is not the whole reason the condition could not decide.
          expr: 'f_secret == "open" and f_other > 0',
        },
      ],
    });
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const verdict = submissionVerdict(
      compiled,
      { values: { f_qty: 1, f_secret: 'open' }, overlay },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    // A readable input the record left unfilled is the respondent's to close, so the requirement
    // stays an open question rather than a skipped check (`RULES-2.1.1`).
    expect(verdict.outcome).toBe('UNDETERMINED');
    if (verdict.outcome !== 'UNDETERMINED') return;
    expect(verdict.form.undeterminedChecks).toEqual([
      { kind: 'required', fieldId: 'f_qty', messageKey: 'm_qty' },
    ]);
  });

  it('refuses a container below its declared minItems, counting an absent array as zero', () => {
    const compiled = compileOrThrow({
      schemaId: 's_submission_min_items',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rooms',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_room_key' },
          minItems: 1,
          fields: [{ fieldId: 'f_room_key', primitive: 'string', control: 'text' }],
        },
      ],
    });
    for (const values of [{}, { f_rooms: [] }]) {
      const outcome = evaluateSubmission(compiled, { values });
      if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
      // The report status is the rules fold and stays PASS; the declared count is the separate
      // readiness answer beside it, exactly as the verdict folds it.
      expect(outcome.report.status).toBe('PASS');
      expect(outcome.readiness.verdict).toBe('BLOCKED');
      expect(outcome.readiness.blockers).toEqual([
        { kind: 'cardinality', fieldId: 'f_rooms', bound: 'minItems', count: 0, limit: 1 },
      ]);
      const verdict = submissionVerdict(compiled, { values }, {});
      expect(verdict.outcome).toBe('BLOCKED');
      if (verdict.outcome !== 'BLOCKED') continue;
      expect(verdict.form.blockers).toEqual([
        { kind: 'cardinality', fieldId: 'f_rooms', bound: 'minItems', count: 0, limit: 1 },
      ]);
    }
    const complete = submissionVerdict(
      compiled,
      { values: { f_rooms: [{ f_room_key: 'r1' }] } },
      {},
    );
    expect(complete.outcome).toBe('SUBMIT');

    // A container holds the array; its count is the same declared fact at any depth.
    const nested = compileOrThrow({
      schemaId: 's_submission_min_items_nested',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_rooms',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_room_key' },
              minItems: 1,
              fields: [{ fieldId: 'f_room_key', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    });
    const nestedVerdict = submissionVerdict(nested, { values: { f_box: {} } }, {});
    expect(nestedVerdict.outcome).toBe('BLOCKED');
    if (nestedVerdict.outcome !== 'BLOCKED') return;
    expect(nestedVerdict.form.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_rooms', bound: 'minItems', count: 0, limit: 1 },
    ]);
  });

  it('counts an absent array as zero through the writable body and the held record', () => {
    // The same declared count, through the two paths this door now owns: the body is the
    // principal's writable answers (so a read_only array is absent from it), and the server's
    // held record is what the evaluation counts. An absent array is zero entries on every one
    // of them, and a held empty list is the same decided zero — never a skipped declaration.
    const compiled = compileOrThrow({
      schemaId: 's_submission_min_items_writable',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rooms',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_room_key' },
          minItems: 1,
          fields: [{ fieldId: 'f_room_key', primitive: 'string', control: 'text' }],
        },
      ],
    });
    const access = [{ fieldId: 'f_rooms', access: 'read_only' }] as const;
    const trust = { kind: 'access', entries: access } as const;
    const values = exportSubmission(
      compiled,
      { values: { f_rooms: [] }, access },
      {},
      { writableOnly: true },
    );
    expect(values).toEqual({});
    const body = { values };

    const absent = evaluateSubmission(compiled, body, {}, {}, trust);
    if (absent.outcome === 'refused') throw new Error(JSON.stringify(absent.refusal));
    // The report's `status` is the rules fold; the declared count is the readiness answer beside
    // it on the envelope, and the verdict folds that answer. Neither a writable body nor a held
    // record may skip the declaration: an absent array is zero entries and a held empty list is
    // the same zero.
    expect(absent.report.status).toBe('PASS');
    expect(absent.report.rules).toEqual([]);
    expect(absent.readiness.verdict).toBe('BLOCKED');
    expect(absent.readiness.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_rooms', bound: 'minItems', count: 0, limit: 1 },
    ]);
    expect(submissionVerdict(compiled, body, {}, {}, trust).outcome).toBe('BLOCKED');

    const heldEmpty = evaluateSubmission(
      compiled,
      body,
      {},
      { heldValues: { f_rooms: [] } },
      trust,
    );
    if (heldEmpty.outcome === 'refused') throw new Error(JSON.stringify(heldEmpty.refusal));
    expect(heldEmpty.report.status).toBe('PASS');
    expect(heldEmpty.readiness.verdict).toBe('BLOCKED');
    expect(
      submissionVerdict(compiled, body, {}, { heldValues: { f_rooms: [] } }, trust).outcome,
    ).toBe('BLOCKED');

    const heldRow = { heldValues: { f_rooms: [{ f_room_key: 'r1' }] } } as const;
    const held = evaluateSubmission(compiled, body, {}, heldRow, trust);
    if (held.outcome === 'refused') throw new Error(JSON.stringify(held.refusal));
    expect(held.report.status).toBe('PASS');
    expect(held.readiness.verdict).toBe('SUBMIT');
    expect(submissionVerdict(compiled, body, {}, heldRow, trust).outcome).toBe('SUBMIT');
  });
});

/* ---------------------------------------------------------------------------------------
 * The verdict is total and exclusive, and a server handoff stays a handoff.
 * ------------------------------------------------------------------------------------- */

function integerField(fieldId: string): CompiledField {
  return { fieldId, primitive: 'integer', control: 'integer' };
}

function validateRule(
  ruleId: string,
  fieldId: string,
  expr: ExprNode,
  evaluateOn: 'client' | 'server' = 'client',
): CompiledRule {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn,
    messageKey: `validate.${ruleId}`,
    expr,
  };
}

function verdictSchema(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 's_submission_verdict_arms',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [integerField('f_qty'), integerField('f_other'), integerField('f_missing')],
    rules,
  };
}

describe('the three-arm verdict is total and exclusive', () => {
  it('keeps a server check a handoff: SUBMIT is reachable, ready is true, deferred is named', () => {
    const compiled = verdictSchema([validateRule('r_server', 'f_qty', TRUE, 'server')]);
    const state = describeFormState(compiled, { values: { f_qty: 1 } });
    expect(state.verdict).toBe('SUBMIT');
    expect(state.ready).toBe(true);
    expect(state.hasDeferredChecks).toBe(true);

    const verdict = submissionVerdict(compiled, { values: { f_qty: 1 } }, {});
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.deferred).toBe(true);
    expect(verdict.values).toEqual({ f_qty: 1 });
  });

  it('lets a decided failure outrank an open question and keeps both facts', () => {
    const compiled = verdictSchema([
      validateRule('r_fail', 'f_qty', {
        kind: 'literal',
        domain: 'boolean',
        value: false,
      }),
      validateRule('r_open', 'f_missing', {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_missing' },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      }),
    ]);
    const state = describeFormState(compiled, { values: { f_qty: 1 } });
    expect(state.blockers).toContainEqual(
      expect.objectContaining({ kind: 'rule', ruleId: 'r_fail' }),
    );
    expect(state.undeterminedChecks).toContainEqual(
      expect.objectContaining({ kind: 'rule', ruleId: 'r_open' }),
    );
    expect(state.hasUndeterminedChecks).toBe(true);
    expect(state.verdict).toBe('BLOCKED');
    expect(state.ready).toBe(false);
  });

  it('ties ready to SUBMIT alone across all three arms', () => {
    const cases = [
      { name: 'SUBMIT', values: { f_qty: 1 }, rules: [validateRule('r_qty', 'f_qty', TRUE)] },
      {
        name: 'BLOCKED',
        values: { f_qty: -1 },
        rules: [
          validateRule('r_qty', 'f_qty', {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'path', path: 'f_qty' },
              { kind: 'literal', domain: 'integer', value: 0 },
            ],
          }),
        ],
      },
      {
        name: 'UNDETERMINED',
        values: {},
        rules: [
          validateRule('r_qty', 'f_qty', {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'path', path: 'f_missing' },
              { kind: 'literal', domain: 'integer', value: 0 },
            ],
          }),
        ],
      },
    ] as const;
    for (const entry of cases) {
      const state = describeFormState(verdictSchema(entry.rules), { values: entry.values });
      expect(state.verdict, entry.name).toBe(entry.name);
      expect(state.ready, entry.name).toBe(state.verdict === 'SUBMIT');
    }
  });
});

/* ---------------------------------------------------------------------------------------
 * A hidden field is not an admission condition.
 * ------------------------------------------------------------------------------------- */

const showVin: CompiledRule = {
  ruleId: 'r_show_vin',
  kind: 'visible',
  scope: 'field',
  fieldId: 'f_vin',
  evaluateOn: 'client',
  expr: { kind: 'path', path: 'f_flag' },
};

const vinValid: CompiledRule = {
  ruleId: 'r_vin',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_vin',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.vin',
  expr: {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'call', op: 'len', args: [{ kind: 'path', path: 'f_vin' }] },
      { kind: 'literal', domain: 'integer', value: 17 },
    ],
  },
};

const vehicleSchema: CompiledSchema = {
  schemaId: 's_submission_hidden',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_vin', primitive: 'string', control: 'text' },
  ],
  rules: [showVin, vinValid],
};

describe('a hidden field never blocks', () => {
  it('drops the failure of a hidden field but keeps it when the field is visible', () => {
    const hidden = submissionVerdict(
      vehicleSchema,
      { values: { f_flag: false, f_vin: 'SHORT' } },
      {},
    );
    expect(hidden.outcome).toBe('SUBMIT');
    if (hidden.outcome !== 'SUBMIT') return;
    // The report still decided the rule failed; the respondent cannot repair a control that is
    // not on screen, so the admission fold does not read it.
    expect(hidden.report.status).toBe('FAIL');
    expect(hidden.form.blockers).toEqual([]);
    expect(fieldOf(hidden.form, 'f_vin').visible).toBe(false);

    const visible = submissionVerdict(
      vehicleSchema,
      { values: { f_flag: true, f_vin: 'SHORT' } },
      {},
    );
    expect(visible.outcome).toBe('BLOCKED');
    if (visible.outcome !== 'BLOCKED') return;
    expect(visible.form.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_vin', fieldId: 'f_vin', messageKey: 'validate.vin' },
    ]);
  });
});

/* ---------------------------------------------------------------------------------------
 * Row identity: a failure names its row, and unaddressable identity is never a pass.
 * ------------------------------------------------------------------------------------- */

function rowSchema(rules: readonly CompiledRule[]): CompiledSchema {
  return compileOrThrow({
    schemaId: 's_submission_row_identity',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
        ],
      },
    ],
    messages: { m_qty: { en: 'Qty.' }, m_amount: { en: 'Amount required.' } },
    rules,
  });
}

const ROW_VALIDATE: CompiledRule = {
  ruleId: 'r_qty_positive',
  kind: 'validate',
  scope: 'item',
  fieldId: 'f_rows',
  targetFieldId: 'f_qty',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm_qty',
  expr: {
    kind: 'compare',
    op: '>',
    args: [
      { kind: 'path', path: '$it.f_qty' },
      { kind: 'literal', domain: 'integer', value: 0 },
    ],
  },
};

const ROW_REQUIRED: CompiledRule = {
  ruleId: 'r_amount_required',
  kind: 'required',
  scope: 'item',
  fieldId: 'f_rows',
  targetFieldId: 'f_amount',
  evaluateOn: 'client',
  messageKey: 'm_amount',
  expr: TRUE,
};

describe('row identity reaches the verdict', () => {
  it('names the failing row in a blocker', () => {
    const verdict = submissionVerdict(
      rowSchema([ROW_VALIDATE]),
      {
        values: {
          f_rows: [
            { f_key: 'r1', f_qty: 2 },
            { f_key: 'r2', f_qty: -1 },
          ],
        },
      },
      {},
    );
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_qty_positive',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'm_qty',
      },
    ]);
  });

  it('treats a duplicate natural key as data: the report answers per row and the verdict refuses', () => {
    const compiled = rowSchema([ROW_VALIDATE]);
    const values = {
      f_rows: [
        { f_key: 'a', f_qty: -1 },
        { f_key: 'a', f_qty: -2 },
      ],
    };
    const verdict = submissionVerdict(compiled, { values }, {});
    // Readiness must not lose that decision because the rows cannot be keyed uniquely.
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    // The evaluation already models the duplicate: two decided failures carrying the key the
    // record states, and one named identity diagnostic rather than an engine error.
    expect(verdict.report.rules.map((result) => [result.status, result.rowKey])).toEqual([
      ['FAIL', 'a'],
      ['FAIL', 'a'],
    ]);
    expect(verdict.report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ROW_IDENTITY', fieldId: 'f_rows' }),
    );
    expect(verdict.form.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_qty_positive',
        fieldId: 'f_qty',
        rowKey: 'a',
        messageKey: 'm_qty',
      },
    ]);
  });

  it('names the offending key when a duplicate array cannot decide a requirement', () => {
    const compiled = rowSchema([ROW_REQUIRED]);
    const verdict = submissionVerdict(
      compiled,
      { values: { f_rows: [{ f_key: 'a' }, { f_key: 'a' }] } },
      {},
    );
    // The requirement's condition never decided over a row the array cannot name, so the open
    // question is stated once for the key the record states — not admitted, and not invented.
    expect(verdict.outcome).toBe('UNDETERMINED');
    if (verdict.outcome !== 'UNDETERMINED') return;
    expect(verdict.form.undeterminedChecks).toEqual([
      { kind: 'required', fieldId: 'f_amount', rowKey: 'a', messageKey: 'm_amount' },
    ]);
  });

  it('never invents a row when the natural key is missing, and never submits', () => {
    const compiled = rowSchema([ROW_REQUIRED]);
    const verdict = submissionVerdict(compiled, { values: { f_rows: [{ f_amount: '10' }] } }, {});
    // The requirement was never decided, so it is an open question rather than a pass.
    expect(verdict.outcome).toBe('UNDETERMINED');
    if (verdict.outcome !== 'UNDETERMINED') return;
    // `IDENT-2.1.9`: one answer against the array, with the reason named, and no invented row.
    expect(verdict.report.rules).toEqual([
      expect.objectContaining({ ruleId: 'r_amount_required', status: 'UNKNOWN' }),
    ]);
    expect(verdict.report.rules[0]?.rowKey).toBeUndefined();
    expect(verdict.report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'ROW_IDENTITY',
        fieldId: 'f_rows',
        params: expect.objectContaining({ reason: 'unkeyed' }),
      }),
    );
    expect(verdict.form.undeterminedChecks).toEqual([
      { kind: 'required', fieldId: 'f_amount', messageKey: 'm_amount' },
    ]);
  });

  it('skips an item-scope requirement whose condition it may not read', () => {
    const compiled = compileOrThrow({
      schemaId: 's_submission_row_condition',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
            { fieldId: 'f_secret', primitive: 'string', control: 'text' },
          ],
        },
      ],
      messages: { m_amount: { en: 'Amount required.' } },
      rules: [
        {
          ruleId: 'r_amount_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_amount',
          evaluateOn: 'client',
          messageKey: 'm_amount',
          expr: '$it.f_secret == "open"',
        },
      ],
    });
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const verdict = submissionVerdict(
      compiled,
      { values: { f_rows: [{ f_key: 'r1', f_secret: 'open' }] }, overlay },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    // The condition's only undecided cause is a member this device may not read, for every row.
    // No respondent action settles it, so the row states no requirement and readiness submits
    // (`RULES-2.1.1`); the report still states the rule `UNKNOWN`.
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.form.undeterminedChecks).toEqual([]);
    expect(verdict.report.rules.find((rule) => rule.ruleId === 'r_amount_required')?.status).toBe(
      'UNKNOWN',
    );
  });

  it('keeps an item-scope requirement open when its condition read an unfilled member', () => {
    const compiled = compileOrThrow({
      schemaId: 's_submission_row_condition_unfilled',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
            { fieldId: 'f_other', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_secret', primitive: 'string', control: 'text' },
          ],
        },
      ],
      messages: { m_amount: { en: 'Amount required.' } },
      rules: [
        {
          ruleId: 'r_amount_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_amount',
          evaluateOn: 'client',
          messageKey: 'm_amount',
          // The row's own readable member holds no value, so the row can be filled before the
          // condition is answerable.
          expr: '$it.f_secret == "open" and $it.f_other > 0',
        },
      ],
    });
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const verdict = submissionVerdict(
      compiled,
      { values: { f_rows: [{ f_key: 'r1', f_secret: 'open' }] }, overlay },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    expect(verdict.outcome).toBe('UNDETERMINED');
    if (verdict.outcome !== 'UNDETERMINED') return;
    expect(verdict.form.undeterminedChecks).toEqual([
      { kind: 'required', fieldId: 'f_amount', rowKey: 'r1', messageKey: 'm_amount' },
    ]);
  });
});

/* ---------------------------------------------------------------------------------------
 * An unaddressable row elsewhere is not this rule's refusal.
 * ------------------------------------------------------------------------------------- */

/**
 * Two arrays, one block-severity item rule, and only one of them addressable.
 *
 * `unaddressedItemFailures` reads the results of the rule it is looking at, never another
 * array's rows. A row whose key is duplicated or absent in the array the rule does not name is
 * therefore not a refusal of that rule: the rule answered every row of its own array, so the
 * verdict stays `SUBMIT`. The second case inverts the expression and proves the guard is still
 * live rather than a blanket pass.
 */
describe('an unaddressable row in another array does not block a passing item rule', () => {
  /**
   * A hand-built artifact, not a compiled document: this pins readiness's fold over two
   * arrays, and the compiler is a different seam. The shape is the one the compiler emits for
   * these declarations, so `submissionVerdict` reads it exactly as it reads a compiled one.
   */
  function twoArrays(expr: ExprNode): CompiledSchema {
    return {
      schemaId: 's_submission_unrelated_identity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_left',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_left_key' },
          fields: [
            { fieldId: 'f_left_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_left_qty', primitive: 'integer', control: 'integer' },
          ],
        },
        {
          fieldId: 'f_right',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_right_key' },
          fields: [
            { fieldId: 'f_right_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_right_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_right_positive',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_right',
          targetFieldId: 'f_right_qty',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_right',
          expr,
        },
      ],
    };
  }

  const passing: ExprNode = {
    kind: 'compare',
    op: '>',
    args: [
      { kind: 'path', path: '$it.f_right_qty' },
      { kind: 'literal', domain: 'integer', value: 0 },
    ],
  };

  const rightRow = { f_right: [{ f_right_key: 'r1', f_right_qty: 2 }] };

  it.each([
    [
      'a duplicate key',
      {
        f_left: [
          { f_left_key: 'a', f_left_qty: 1 },
          { f_left_key: 'a', f_left_qty: 2 },
        ],
      },
    ],
    ['a row with no key', { f_left: [{ f_left_qty: 1 }] }],
  ] as const)('keeps SUBMIT when the other array has %s', (_name, left) => {
    const verdict = submissionVerdict(twoArrays(passing), { values: { ...left, ...rightRow } }, {});
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.form.blockers).toEqual([]);
  });

  it('still names the rule when it fails on its own array, so the guard is live', () => {
    const verdict = submissionVerdict(
      twoArrays(passing),
      { values: { f_right: [{ f_right_key: 'r1', f_right_qty: -1 }] } },
      {},
    );
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_right_positive',
        fieldId: 'f_right_qty',
        rowKey: 'r1',
        messageKey: 'm_right',
      },
    ]);
  });
});

/* ---------------------------------------------------------------------------------------
 * Access never leaks, and policy alone decides projection.
 * ------------------------------------------------------------------------------------- */

const SENTINEL_MASKED = 'MARKER-masked-2e19';
const SENTINEL_WRITE_ONLY = 'MARKER-write-only-7c4a';

const ACCESS_OVERLAY: AccessOverlay = {
  accessVersion: 3,
  defaultAccess: 'read_write',
  rules: [
    { kind: 'exact', match: 'f_secret', access: 'masked' },
    { kind: 'exact', match: 'f_written', access: 'write_only' },
  ],
};

/** The one table `r_lookup` reads; declaring it is the artifact's allow-list. */
const CODES_TABLE = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: [SENTINEL_MASKED, SENTINEL_WRITE_ONLY],
} as const;

const accessSchema: CompiledSchema = {
  schemaId: 's_submission_access',
  schemaVersion: 1,
  exprVersion: 1,
  datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: canonicalHash(CODES_TABLE) }],
  fields: [
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_written', primitive: 'string', control: 'text' },
    { fieldId: 'f_visible', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_visible',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_visible',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.visible',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_visible' },
          { kind: 'literal', domain: 'string', value: 'on-screen' },
        ],
      },
      params: {
        secret: { kind: 'path', path: 'f_secret' },
        written: { kind: 'path', path: 'f_written' },
      },
    },
    {
      ruleId: 'r_lookup',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.lookup',
      expr: {
        kind: 'call',
        op: 'in_set',
        args: [
          { kind: 'path', path: 't_codes' },
          { kind: 'path', path: 'f_secret' },
        ],
      },
    },
  ],
};

describe('access never leaks through the verdict', () => {
  it('spells no withheld value in a parameter, lookup, diagnostic or projection', () => {
    const lookup = new MemoryLookupStore([CODES_TABLE]);
    const input: EvaluationInput = {
      values: {
        f_secret: SENTINEL_MASKED,
        f_written: SENTINEL_WRITE_ONLY,
        f_visible: 'not-on-screen',
      },
      overlay: ACCESS_OVERLAY,
    };
    const verdict = submissionVerdict(
      accessSchema,
      input,
      {},
      { lookup },
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    const canonical = canonicalizeRestricted(verdict);
    expect(canonical).not.toContain(SENTINEL_MASKED);
    expect(canonical).not.toContain(SENTINEL_WRITE_ONLY);
    expect(verdict.report.lookups ?? []).toEqual([]);
    const visibleRule = verdict.report.rules.find((result) => result.ruleId === 'r_visible');
    expect(visibleRule?.status).toBe('FAIL');
    // The verdict is the payload the host would quote; its arguments drop the withheld reads.
    expect(visibleRule?.params).toBeUndefined();
  });

  it('round-trips a write_only value only when sessionWrites names it', () => {
    // The projection question alone: no rule, so the verdict states the record rather than a
    // check's outcome.
    const compiled: CompiledSchema = {
      ...accessSchema,
      schemaId: 's_submission_projection',
      rules: [],
    };
    const hydrated = submissionVerdict(
      compiled,
      {
        values: {
          f_secret: SENTINEL_MASKED,
          f_written: SENTINEL_WRITE_ONLY,
          f_visible: 'on-screen',
        },
        overlay: ACCESS_OVERLAY,
      },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    expect(hydrated.outcome).toBe('SUBMIT');
    if (hydrated.outcome !== 'SUBMIT') return;
    // A hydrated `write_only` value and a masked value are both omitted; only the visible field
    // travels.
    expect(hydrated.values).toEqual({ f_visible: 'on-screen' });

    const written = submissionVerdict(
      compiled,
      {
        values: {
          f_secret: SENTINEL_MASKED,
          f_written: SENTINEL_WRITE_ONLY,
          f_visible: 'on-screen',
        },
        overlay: ACCESS_OVERLAY,
        sessionWrites: [{ fieldId: 'f_written' }],
      },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    expect(written.outcome).toBe('SUBMIT');
    if (written.outcome !== 'SUBMIT') return;
    // The session's own write unlocks that target only; the masked value still does not travel.
    expect(written.values).toEqual({ f_written: SENTINEL_WRITE_ONLY, f_visible: 'on-screen' });
  });

  it('drops a hidden value from the projection under onHide exclude and keeps it in values', () => {
    const compiled = requestAssessment();
    const values = { ...vectorValues('request-assessment'), f_access_notes: 'MARKER-hidden-note' };
    const verdict = submissionVerdict(compiled, { values }, {});
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    // The document's policy is `exclude`, so the hidden note does not travel.
    expect(verdict.values).not.toHaveProperty('f_access_notes');
    expect(canonicalizeRestricted(verdict.values)).not.toContain('MARKER-hidden-note');
    // Hiding is not destruction: the captured value is still the field's value, and the
    // caller's record was not mutated by the projection.
    const state = describeFormState(compiled, { values });
    const notes = fieldOf(state, 'f_access_notes');
    expect(notes.visible).toBe(false);
    expect(notes.value).toEqual({ kind: 'value', value: 'MARKER-hidden-note' });
    expect(values['f_access_notes']).toBe('MARKER-hidden-note');
  });
});

/* ---------------------------------------------------------------------------------------
 * Idempotence and determinism on a real compiled artifact.
 * ------------------------------------------------------------------------------------- */

describe('evaluation and the verdict are deterministic', () => {
  it('produces byte-identical reports and a deep-equal verdict for one artifact and input', () => {
    const compiled = requestAssessment();
    const input: EvaluationInput = { values: vectorValues('request-assessment') };

    const firstReport = evaluate(compiled, input);
    const secondReport = evaluate(compiled, input);
    expect(canonicalizeRestricted(secondReport)).toBe(canonicalizeRestricted(firstReport));
    expect(secondReport.reportHash).toBe(firstReport.reportHash);

    const first = submissionVerdict(compiled, input, {});
    const second = submissionVerdict(compiled, input, {});
    expect(second).toEqual(first);
    expect(first.outcome).toBe('SUBMIT');
  });
});
