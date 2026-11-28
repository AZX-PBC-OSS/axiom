import { describe, expect, it } from 'vitest';
import {
  createAccessWindow,
  deriveFormState,
  describeFormState,
  evaluateForm,
  submissionVerdict,
} from '../index.js';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '../index.js';

/**
 * A server-redacted required value is a handoff, not an open question.
 *
 * Redaction is `DEFERRED` by contract (`ACCESS-3.1.2`, `EXPR-9.1.8`): the value exists on the
 * server tier and this device may not read it. Folding its presence into `undetermined` asked
 * the respondent a question only the server can answer, made the verdict `UNDETERMINED`, and
 * left `hasDeferredChecks` false. The requirement now states `deferred` at the field and at
 * each row, leaves local readiness clean, and sets the handoff flag.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'redacted_required',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
  };
}

function requiredField(fieldId: string): CompiledRule {
  return {
    ruleId: `r_${fieldId}_required`,
    kind: 'required',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: TRUE,
  };
}

function requiredMember(arrayFieldId: string, memberId: string): CompiledRule {
  return {
    ruleId: `r_${memberId}_required`,
    kind: 'required',
    scope: 'item',
    fieldId: arrayFieldId,
    targetFieldId: memberId,
    evaluateOn: 'client',
    expr: TRUE,
  };
}

const NAME_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_name', primitive: 'string', control: 'text' },
];

const ROW_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

describe('a redacted required value', () => {
  it('is deferred at the field, so the record submits as a handoff', () => {
    const compiled = schema(NAME_FIELDS, [requiredField('f_name')]);
    const form = describeFormState(compiled, {
      values: { f_name: 'Ada' },
      redacted: [{ fieldId: 'f_name' }],
    });

    const field = form.fields.find((entry) => entry.fieldId === 'f_name');
    expect(field?.missingRequired).toBe('deferred');
    expect(form.undeterminedChecks).toEqual([]);
    expect(form.hasDeferredChecks).toBe(true);
    expect(form.ready).toBe(true);
    expect(form.verdict).toBe('SUBMIT');
  });

  it('reports the handoff through the submission verdict', () => {
    const compiled = schema(NAME_FIELDS, [requiredField('f_name')]);
    const decision = submissionVerdict(
      compiled,
      { values: { f_name: 'Ada' }, redacted: [{ fieldId: 'f_name' }] },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );

    expect(decision.outcome).toBe('SUBMIT');
    if (decision.outcome !== 'SUBMIT') return;
    expect(decision.deferred).toBe(true);
  });

  it('is deferred in the row fold as well', () => {
    const compiled = schema(ROW_FIELDS, [requiredMember('f_rows', 'f_qty')]);
    // Reading an array with a redacted member refuses the whole array read, so the report cannot
    // address the rows. The derivation is handed the snapshot a host already holds: the report
    // from the readable record, and the redaction on the input *and* on the window that input
    // resolves to, because one evaluation's delivery answer is one answer.
    const readable = evaluateForm(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 4 }] },
    });
    const redactedInput = { ...readable.input, redacted: [{ fieldId: 'f_qty' }] };
    const form = deriveFormState(compiled, {
      ...readable,
      input: redactedInput,
      access: createAccessWindow(ROW_FIELDS, redactedInput, {}),
    });

    const qty = form.fields.find((entry) => entry.fieldId === 'f_qty');
    expect(qty?.rows?.map((row) => [row.rowKey, row.required, row.missingRequired])).toEqual([
      ['r1', true, 'deferred'],
    ]);
    expect(qty?.missingRequired).toBe('deferred');
    expect(form.undeterminedChecks).toEqual([]);
    expect(form.hasDeferredChecks).toBe(true);
    expect(form.verdict).toBe('SUBMIT');
  });
});
