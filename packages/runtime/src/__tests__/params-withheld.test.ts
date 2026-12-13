import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '../canonical/jcs.js';
import { createEngine } from '../eval/engine/index.js';
import { evaluate } from '../eval/evaluate.js';
import { describeFormState } from '../eval/state/describe.js';
import type { EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import type { ExprNode, FieldRef, WireValue } from '../model/types.js';

const REPO_ROOT = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../../..');
const REPORT_SCHEMA = JSON.parse(
  readFileSync(nodePath.join(REPO_ROOT, 'spec/metaschema/report.v1.json'), 'utf8'),
) as Schema;
const REPORT_VALIDATOR = new Validator(REPORT_SCHEMA, '2020-12');

const SESSION_PIN = 'PIN-9931';

const path = (target: string): ExprNode => ({ kind: 'path', path: target });
const str = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const bool = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });

function pinLengthAtLeast(target: string, min: number): ExprNode {
  return {
    kind: 'compare',
    op: '>=',
    args: [{ kind: 'call', op: 'len', args: [path(target)] }, int(min)],
  };
}

function writeOnlyInput(
  values: Readonly<Record<string, WireValue>>,
  sessionWrites: readonly FieldRef[] = [{ fieldId: 'f_pin' }],
  writeOnlyFieldId = 'f_pin',
): EvaluationInput {
  return {
    values: { ...values },
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: writeOnlyFieldId, access: 'write_only' }],
    },
    sessionWrites,
  };
}

describe('paramsWithheld on validate rules and derived field messages/blockers', () => {
  const schema: CompiledSchema = {
    schemaId: 'params_withheld_validate',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_pin', primitive: 'string', control: 'password' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    rules: [
      {
        ruleId: 'r_pin_len',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_pin',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.pin_short',
        expr: pinLengthAtLeast('f_pin', 12),
        params: { entered: path('f_pin'), note: path('f_note') },
      },
    ],
  };

  it('sets paramsWithheld: true on RuleResult, FieldMessage, FormBlocker, and EngineFieldState for session-written write_only params', () => {
    const input = writeOnlyInput({ f_pin: SESSION_PIN, f_note: 'visible-note' });
    const report = evaluate(schema, input, {});

    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);

    const rule = report.rules.find((entry) => entry.ruleId === 'r_pin_len');
    expect(rule?.status).toBe('FAIL');
    expect(rule?.params).toBeUndefined();
    expect(rule?.paramsWithheld).toBe(true);

    const state = describeFormState(schema, input, {});
    const field = state.fields.find((entry) => entry.fieldId === 'f_pin');
    expect(field?.messages).toEqual([
      {
        ruleId: 'r_pin_len',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.pin_short',
        paramsWithheld: true,
      },
    ]);

    const blocker = state.blockers.find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_pin_len',
    );
    expect(blocker).toEqual({
      kind: 'rule',
      ruleId: 'r_pin_len',
      fieldId: 'f_pin',
      messageKey: 'validate.pin_short',
      paramsWithheld: true,
    });

    const engine = createEngine(schema, { input, ports: {} });
    expect(engine.getField('f_pin').messages).toEqual([
      {
        ruleId: 'r_pin_len',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.pin_short',
        paramsWithheld: true,
      },
    ]);
  });

  it.each([
    {
      label: 'stored write_only without sessionWrites',
      input: {
        values: { f_pin: SESSION_PIN, f_note: 'ok' },
        access: [
          { fieldId: 'f_pin', access: 'write_only' as const },
          { fieldId: 'f_note', access: 'read_write' as const },
        ],
      },
    },
    {
      label: 'masked field',
      input: {
        values: { f_pin: SESSION_PIN, f_note: 'ok' },
        access: [
          { fieldId: 'f_pin', access: 'masked' as const },
          { fieldId: 'f_note', access: 'read_write' as const },
        ],
      },
    },
    {
      label: 'hidden field',
      input: {
        values: { f_pin: SESSION_PIN, f_note: 'ok' },
        access: [
          { fieldId: 'f_pin', access: 'hidden' as const },
          { fieldId: 'f_note', access: 'read_write' as const },
        ],
      },
    },
    {
      label: 'server-redacted field',
      input: {
        values: { f_note: 'ok' },
        access: [
          { fieldId: 'f_pin', access: 'read_write' as const },
          { fieldId: 'f_note', access: 'read_write' as const },
        ],
        redacted: [{ fieldId: 'f_pin' }],
      },
    },
  ])('sets paramsWithheld: true when a parameter reads a $label', ({ input }) => {
    const report = evaluate(schema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    const rule = report.rules.find((entry) => entry.ruleId === 'r_pin_len');
    expect(rule?.params).toBeUndefined();
    expect(rule?.paramsWithheld).toBe(true);
  });

  it('sets paramsWithheld: true when a parameter reads a field excluded by a visible rule', () => {
    const excludedSchema: CompiledSchema = {
      schemaId: 'params_withheld_visible_exclude',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_secret', primitive: 'string', control: 'text', onHide: 'exclude' },
        { fieldId: 'f_check', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_hide',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_secret',
          evaluateOn: 'client',
          expr: bool(false),
        },
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_check',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.check',
          expr: bool(false),
          params: { secret: path('f_secret') },
        },
      ],
    };
    const report = evaluate(excludedSchema, { values: { f_secret: SESSION_PIN, f_check: 'x' } });
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
    const rule = report.rules.find((entry) => entry.ruleId === 'r_check');
    expect(rule?.params).toBeUndefined();
    expect(rule?.paramsWithheld).toBe(true);
  });
});

describe('paramsWithheld on gate items and gate verdict blockers', () => {
  it('propagates paramsWithheld: true across GateItemResult and gate FormBlocker', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_gate',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_pin', primitive: 'string', control: 'password' }],
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'gate.blocked',
          expr: bool(true),
          params: { pin: path('f_pin') },
          gate: {
            hard: true,
            items: [
              {
                itemId: 'g_pin',
                messageKey: 'gate.item.pin',
                expr: pinLengthAtLeast('f_pin', 12),
                params: { pin: path('f_pin') },
              },
            ],
          },
        },
      ],
    };

    const input = writeOnlyInput({ f_pin: SESSION_PIN });
    const report = evaluate(schema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);

    const gateRule = report.rules.find((entry) => entry.ruleId === 'r_gate');
    expect(gateRule?.params).toBeUndefined();
    expect(gateRule?.paramsWithheld).toBe(true);

    const gateReport = report.gates?.['r_gate'];
    if (gateReport === undefined || !('items' in gateReport)) {
      throw new Error('expected active gate report');
    }
    expect(gateReport.items[0]?.params).toBeUndefined();
    expect(gateReport.items[0]?.paramsWithheld).toBe(true);

    const state = describeFormState(schema, input, {});
    const blocker = state.blockers.find((entry) => entry.kind === 'gate');
    expect(blocker).toEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'g_pin',
      messageKey: 'gate.item.pin',
      paramsWithheld: true,
      fields: [{ fieldId: 'f_pin' }],
    });
  });

  it('propagates paramsWithheld: true to the gate verdict rule blocker when the gate expression fails', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_gate_verdict',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_pin', primitive: 'string', control: 'password' }],
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'gate.blocked',
          expr: pinLengthAtLeast('f_pin', 12),
          params: { pin: path('f_pin') },
          gate: {
            hard: true,
            items: [{ itemId: 'g_ok', messageKey: 'gate.item.ok', expr: bool(true) }],
          },
        },
      ],
    };

    const input = writeOnlyInput({ f_pin: SESSION_PIN });
    const state = describeFormState(schema, input, {});
    const blocker = state.blockers.find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_gate',
    );
    expect(blocker).toEqual({
      kind: 'rule',
      ruleId: 'r_gate',
      messageKey: 'gate.blocked',
      paramsWithheld: true,
    });
  });
});

describe('paramsWithheld on screen messages and reasons', () => {
  it('propagates params and paramsWithheld across FormScreenState, screen FormBlocker, and screen FormUndeterminedCheck', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_screen',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password' },
        { fieldId: 'f_flag', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'screen.review',
          params: { pin: path('f_pin') },
          expr: bool(true),
          referWhen: bool(true),
          reasons: [
            {
              code: 'PIN_REVIEW',
              messageKey: 'screen.reason.pin',
              when: bool(true),
              params: { pin: path('f_pin') },
            },
          ],
        },
        {
          ruleId: 'r_screen_unknown',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'screen.pending',
          params: { pin: path('f_pin') },
          expr: { kind: 'compare', op: '==', args: [path('f_flag'), str('ok')] },
        },
      ],
    };

    const input = writeOnlyInput({ f_pin: SESSION_PIN });
    const report = evaluate(schema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);

    const screenReport = report.screens?.['r_screen'];
    expect(screenReport?.reasons).toEqual([
      {
        code: 'PIN_REVIEW',
        messageKey: 'screen.reason.pin',
        paramsWithheld: true,
      },
    ]);

    const state = describeFormState(schema, input, {});
    const screen = state.screens.find((entry) => entry.screenId === 'r_screen');
    expect(screen).toEqual({
      screenId: 'r_screen',
      severity: 'block',
      messageKey: 'screen.review',
      paramsWithheld: true,
      outcome: 'SCREEN_REFER',
      reasons: [
        {
          code: 'PIN_REVIEW',
          messageKey: 'screen.reason.pin',
          paramsWithheld: true,
        },
      ],
    });
    const blocker = state.blockers.find((entry) => entry.kind === 'screen');
    expect(blocker).toEqual({
      kind: 'screen',
      screenId: 'r_screen',
      outcome: 'SCREEN_REFER',
      messageKey: 'screen.review',
      paramsWithheld: true,
      reasons: [
        {
          code: 'PIN_REVIEW',
          messageKey: 'screen.reason.pin',
          paramsWithheld: true,
        },
      ],
    });
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'screen',
      screenId: 'r_screen_unknown',
      messageKey: 'screen.pending',
      paramsWithheld: true,
    });

    // When the parameter is readable, screen params propagate instead of paramsWithheld.
    const readableState = describeFormState(
      schema,
      {
        values: { f_pin: 'VISIBLE-PIN' },
        access: [
          { fieldId: 'f_pin', access: 'read_write' },
          { fieldId: 'f_flag', access: 'read_write' },
        ],
      },
      {},
    );
    expect(readableState.screens.find((entry) => entry.screenId === 'r_screen')).toEqual({
      screenId: 'r_screen',
      severity: 'block',
      messageKey: 'screen.review',
      params: { pin: 'VISIBLE-PIN' },
      outcome: 'SCREEN_REFER',
      reasons: [
        {
          code: 'PIN_REVIEW',
          messageKey: 'screen.reason.pin',
          params: { pin: 'VISIBLE-PIN' },
        },
      ],
    });
    expect(readableState.blockers.find((entry) => entry.kind === 'screen')).toEqual({
      kind: 'screen',
      screenId: 'r_screen',
      outcome: 'SCREEN_REFER',
      messageKey: 'screen.review',
      params: { pin: 'VISIBLE-PIN' },
      reasons: [
        {
          code: 'PIN_REVIEW',
          messageKey: 'screen.reason.pin',
          params: { pin: 'VISIBLE-PIN' },
        },
      ],
    });
    expect(readableState.undeterminedChecks).toContainEqual({
      kind: 'screen',
      screenId: 'r_screen_unknown',
      messageKey: 'screen.pending',
      params: { pin: 'VISIBLE-PIN' },
    });
  });
});

describe('paramsWithheld on required messages and undetermined checks', () => {
  it('propagates paramsWithheld: true across FormFieldState, EngineFieldState, required FormBlocker, and FormUndeterminedCheck', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_required',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password' },
        { fieldId: 'f_reason', primitive: 'string', control: 'text' },
        { fieldId: 'f_gate_flag', primitive: 'boolean', control: 'switch' },
        { fieldId: 'f_extra', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_reason_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_reason',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'required.reason',
          expr: bool(true),
          params: { pin: path('f_pin') },
        },
        {
          ruleId: 'r_extra_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_extra',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'required.extra',
          expr: { kind: 'compare', op: '==', args: [path('f_gate_flag'), bool(true)] },
          params: { pin: path('f_pin') },
        },
      ],
    };

    const input = writeOnlyInput({ f_pin: SESSION_PIN });
    const state = describeFormState(schema, input, {});
    const reason = state.fields.find((entry) => entry.fieldId === 'f_reason');
    expect(reason?.requiredMessageKey).toBe('required.reason');
    expect(reason?.requiredParams).toBeUndefined();
    expect(reason?.requiredParamsWithheld).toBe(true);

    const requiredBlocker = state.blockers.find(
      (entry) => entry.kind === 'required' && entry.fieldId === 'f_reason',
    );
    expect(requiredBlocker).toEqual({
      kind: 'required',
      fieldId: 'f_reason',
      messageKey: 'required.reason',
      paramsWithheld: true,
    });

    const undeterminedRequired = state.undeterminedChecks.find(
      (entry) => entry.kind === 'required' && entry.fieldId === 'f_extra',
    );
    expect(undeterminedRequired).toEqual({
      kind: 'required',
      fieldId: 'f_extra',
      messageKey: 'required.extra',
      paramsWithheld: true,
    });

    const engine = createEngine(schema, { input, ports: {} });
    const snapshot = engine.getField('f_reason');
    expect(snapshot.requiredMessageKey).toBe('required.reason');
    expect(snapshot.requiredParams).toBeUndefined();
    expect(snapshot.requiredParamsWithheld).toBe(true);
  });

  it('propagates paramsWithheld: true on FormUndeterminedCheck when a validate rule is UNKNOWN on an unfilled readable field', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_undetermined_rule',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_qty_positive',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_qty',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.qty',
          expr: { kind: 'compare', op: '>', args: [path('f_qty'), int(0)] },
          params: { pin: path('f_pin') },
        },
      ],
    };

    const input = writeOnlyInput({ f_pin: SESSION_PIN });
    const state = describeFormState(schema, input, {});
    expect(state.verdict).toBe('UNDETERMINED');
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_qty_positive',
        fieldId: 'f_qty',
        messageKey: 'validate.qty',
        paramsWithheld: true,
      },
    ]);
  });

  it('propagates paramsWithheld: true for item-scoped required rules on rows and row snapshots', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_item_required',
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
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_row_note_req',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'required.row_note',
          expr: bool(true),
          params: { pin: path('$it.f_pin') },
        },
      ],
    };

    const input = writeOnlyInput({ f_rows: [{ f_key: 'r1', f_pin: SESSION_PIN }] }, [
      { fieldId: 'f_pin', rowKey: 'r1' },
    ]);
    const state = describeFormState(schema, input, {});
    const note = state.fields.find((entry) => entry.fieldId === 'f_note');
    expect(note?.rows?.[0]?.requiredMessageKey).toBe('required.row_note');
    expect(note?.rows?.[0]?.requiredParams).toBeUndefined();
    expect(note?.rows?.[0]?.requiredParamsWithheld).toBe(true);

    const blocker = state.blockers.find((entry) => entry.kind === 'required');
    expect(blocker).toEqual({
      kind: 'required',
      fieldId: 'f_note',
      rowKey: 'r1',
      rowName: 'r1',
      messageKey: 'required.row_note',
      paramsWithheld: true,
    });

    const engine = createEngine(schema, { input, ports: {} });
    const rowSnapshot = engine.getField('f_note', 'r1');
    expect(rowSnapshot.requiredMessageKey).toBe('required.row_note');
    expect(rowSnapshot.requiredParams).toBeUndefined();
    expect(rowSnapshot.requiredParamsWithheld).toBe(true);
  });
});

describe('paramsWithheld on option availability', () => {
  it('sets paramsWithheld: true on UnavailableOption and unavailableOption FormBlocker', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_option',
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
              availableWhen: pinLengthAtLeast('f_pin', 12),
              unavailableMessageKey: 'opt.fast.unavailable',
              unavailableParams: { pin: path('f_pin') },
            },
          ],
        },
      ],
    };

    const input = writeOnlyInput({ f_pin: SESSION_PIN, f_mode: 'fast' });
    const state = describeFormState(schema, input, {});
    const mode = state.fields.find((entry) => entry.fieldId === 'f_mode');
    expect(mode?.unavailableOptions).toEqual([
      {
        code: 'fast',
        state: 'unavailable',
        messageKey: 'opt.fast.unavailable',
        paramsWithheld: true,
      },
    ]);
    expect(state.blockers).toContainEqual({
      kind: 'unavailableOption',
      fieldId: 'f_mode',
      code: 'fast',
      messageKey: 'opt.fast.unavailable',
      paramsWithheld: true,
    });
  });
});

describe('binder-quote taint propagation for paramsWithheld', () => {
  const rowSchema: CompiledSchema = {
    schemaId: 'params_withheld_binder_rows',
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
          { fieldId: 'f_tag', primitive: 'string', control: 'text' },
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
        expr: pinLengthAtLeast('$it.f_pin', 12),
        params: { pin: path('$it.f_pin') },
      },
      {
        ruleId: 'r_row_tag',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_tag',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.row_tag',
        expr: { kind: 'compare', op: '==', args: [path('$it.f_tag'), str('expected')] },
        params: { tag: path('$it.f_tag') },
      },
    ],
  };

  it('sets paramsWithheld: true on the binder-quoted write_only rule while omitting it on a readable sibling rule', () => {
    const input = writeOnlyInput(
      { f_rows: [{ f_key: 'r1', f_pin: SESSION_PIN, f_tag: 'actual' }] },
      [{ fieldId: 'f_pin', rowKey: 'r1' }],
    );
    const report = evaluate(rowSchema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);

    const pinResult = report.rules.find((entry) => entry.ruleId === 'r_row_pin');
    expect(pinResult?.status).toBe('FAIL');
    expect(pinResult?.params).toBeUndefined();
    expect(pinResult?.paramsWithheld).toBe(true);

    const tagResult = report.rules.find((entry) => entry.ruleId === 'r_row_tag');
    expect(tagResult?.status).toBe('FAIL');
    expect(tagResult?.params).toEqual({ tag: 'actual' });
    expect('paramsWithheld' in (tagResult ?? {})).toBe(false);

    const state = describeFormState(rowSchema, input, {});
    const pinBlocker = state.blockers.find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_row_pin',
    );
    expect(pinBlocker).toEqual({
      kind: 'rule',
      ruleId: 'r_row_pin',
      fieldId: 'f_pin',
      rowKey: 'r1',
      messageKey: 'validate.row_pin',
      paramsWithheld: true,
    });
  });

  it('propagates binder-quote taint through a comprehension over a declared array', () => {
    const schema: CompiledSchema = {
      schemaId: 'params_withheld_comprehension',
      schemaVersion: 1,
      exprVersion: 1,
      fields: rowSchema.fields,
      rules: [
        {
          ruleId: 'r_comp',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.comp',
          expr: bool(false),
          params: {
            pins: {
              kind: 'call',
              op: 'map',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'r' },
                  source: path('f_rows'),
                  valueExpr: path('r.f_pin'),
                },
              ],
            },
          },
        },
      ],
    };

    const input = writeOnlyInput({ f_rows: [{ f_key: 'r1', f_pin: SESSION_PIN, f_tag: 'a' }] }, [
      { fieldId: 'f_pin', rowKey: 'r1' },
    ]);
    const report = evaluate(schema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    expect(canonicalizeRestricted(report)).not.toContain(SESSION_PIN);
    const rule = report.rules.find((entry) => entry.ruleId === 'r_comp');
    expect(rule?.params).toBeUndefined();
    expect(rule?.paramsWithheld).toBe(true);
  });

  it('sets paramsWithheld: true when an item binder reads a server-redacted member', () => {
    const input: EvaluationInput = {
      values: { f_rows: [{ f_key: 'r1', f_pin: SESSION_PIN, f_tag: 'actual' }] },
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_key', access: 'read_write' },
        { fieldId: 'f_pin', access: 'read_write' },
        { fieldId: 'f_tag', access: 'read_write' },
      ],
      redacted: [{ fieldId: 'f_pin', rowKey: 'r1' }],
    };

    const report = evaluate(rowSchema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
    const pinResult = report.rules.find((entry) => entry.ruleId === 'r_row_pin');
    expect(pinResult?.params).toBeUndefined();
    expect(pinResult?.paramsWithheld).toBe(true);
  });
});

describe('non-withheld rules omit paramsWithheld', () => {
  const schema: CompiledSchema = {
    schemaId: 'params_not_withheld',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_ok', primitive: 'string', control: 'text' },
      { fieldId: 'f_missing', primitive: 'string', control: 'text' },
      { fieldId: 'f_redacted_flag', primitive: 'boolean', control: 'switch' },
    ],
    rules: [
      {
        ruleId: 'r_resolved',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ok',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.resolved',
        expr: bool(false),
        params: { value: path('f_ok') },
      },
      {
        ruleId: 'r_no_params',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ok',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.no_params',
        expr: bool(false),
      },
      {
        ruleId: 'r_absent_param',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ok',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.absent_param',
        expr: bool(false),
        params: { missing: path('f_missing') },
      },
      {
        ruleId: 'r_error_param',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ok',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.error_param',
        expr: bool(false),
        params: { bad: { kind: 'call', op: '/', args: [int(1), int(0)] } },
      },
      {
        ruleId: 'r_kleene_absorbed',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ok',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.kleene',
        expr: bool(false),
        params: { flag: { kind: 'or', args: [path('f_redacted_flag'), bool(true)] } },
      },
    ],
  };

  it('omits paramsWithheld when params resolve, are undeclared, are genuinely absent, raise an error, or absorb a deferred operand', () => {
    const input: EvaluationInput = {
      values: { f_ok: 'hello' },
      redacted: [{ fieldId: 'f_redacted_flag' }],
    };
    const report = evaluate(schema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);

    const byId = new Map(report.rules.map((entry) => [entry.ruleId, entry] as const));

    expect(byId.get('r_resolved')?.params).toEqual({ value: 'hello' });
    expect('paramsWithheld' in (byId.get('r_resolved') ?? {})).toBe(false);

    expect(byId.get('r_no_params')?.params).toBeUndefined();
    expect('paramsWithheld' in (byId.get('r_no_params') ?? {})).toBe(false);

    expect(byId.get('r_absent_param')?.params).toBeUndefined();
    expect('paramsWithheld' in (byId.get('r_absent_param') ?? {})).toBe(false);

    expect(byId.get('r_error_param')?.params).toBeUndefined();
    expect('paramsWithheld' in (byId.get('r_error_param') ?? {})).toBe(false);
    expect(
      report.diagnostics.some(
        (entry) => entry.code === 'ENGINE_ERROR' && entry.ruleId === 'r_error_param',
      ),
    ).toBe(true);

    expect(byId.get('r_kleene_absorbed')?.params).toEqual({ flag: true });
    expect('paramsWithheld' in (byId.get('r_kleene_absorbed') ?? {})).toBe(false);
  });

  it('metaschema refuses a report entry carrying both params and paramsWithheld: true', () => {
    const baseReport = evaluate(schema, { values: { f_ok: 'hello' } }, {});
    const invalid = {
      ...baseReport,
      rules: baseReport.rules.map((rule) =>
        rule.ruleId === 'r_resolved' ? { ...rule, paramsWithheld: true } : rule,
      ),
    };
    expect(REPORT_VALIDATOR.validate(invalid).valid).toBe(false);
  });
});

describe('paramsWithheld separates access redaction from server-tier DEFERRED computes', () => {
  const schema: CompiledSchema = {
    schemaId: 'params_server_compute_vs_redaction',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_items', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_redacted', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_line_id' },
        fields: [
          { fieldId: 'f_line_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_line_total', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_line_secret', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'server',
        expr: { kind: 'call', op: '*', args: [path('f_items'), int(2)] },
      },
      {
        ruleId: 'r_line_total',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_lines',
        targetFieldId: 'f_line_total',
        evaluateOn: 'server',
        expr: { kind: 'call', op: '*', args: [path('$it.f_qty'), int(10)] },
      },
      {
        ruleId: 'r_check_server_first',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'm.check',
        params: { total: path('f_total') },
        expr: bool(false),
      },
      {
        ruleId: 'r_check_server_second',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'm.check',
        params: { total: path('f_total') },
        expr: bool(false),
      },
      {
        ruleId: 'r_check_redacted_first',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'm.check',
        params: { secret: path('f_redacted') },
        expr: bool(false),
      },
      {
        ruleId: 'r_check_redacted_cached',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'm.check',
        params: { secret: path('f_redacted') },
        expr: bool(false),
      },
      {
        ruleId: 'r_check_item_server_compute',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_lines',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'm.check',
        params: { lineTotal: path('$it.f_line_total') },
        expr: bool(false),
      },
      {
        ruleId: 'r_check_item_redacted',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_lines',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'm.check',
        params: { lineSecret: path('$it.f_line_secret') },
        expr: bool(false),
      },
    ],
  };

  it('omits paramsWithheld for server-tier compute reads (field and item) while setting it for direct, cached, and binder redactions', () => {
    const input: EvaluationInput = {
      values: {
        f_items: 3,
        f_lines: [{ f_line_id: 'l1', f_qty: 4, f_line_secret: 99 }],
      },
      redacted: [{ fieldId: 'f_redacted' }, { fieldId: 'f_line_secret', rowKey: 'l1' }],
    };
    const report = evaluate(schema, input, {});
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);

    const byId = new Map(report.rules.map((entry) => [entry.ruleId, entry] as const));

    // Direct server-tier compute: params omitted, paramsWithheld omitted.
    const serverFirst = byId.get('r_check_server_first');
    expect(serverFirst?.params).toBeUndefined();
    expect(Object.hasOwn(serverFirst ?? {}, 'paramsWithheld')).toBe(false);

    // Second read of server-tier compute: still omits paramsWithheld.
    const serverSecond = byId.get('r_check_server_second');
    expect(serverSecond?.params).toBeUndefined();
    expect(Object.hasOwn(serverSecond ?? {}, 'paramsWithheld')).toBe(false);

    // Direct redaction control: params omitted, paramsWithheld: true.
    const redactedFirst = byId.get('r_check_redacted_first');
    expect(redactedFirst?.params).toBeUndefined();
    expect(redactedFirst?.paramsWithheld).toBe(true);

    // Cache-hit read of the same redacted path: still marks paramsWithheld: true.
    const redactedCached = byId.get('r_check_redacted_cached');
    expect(redactedCached?.params).toBeUndefined();
    expect(redactedCached?.paramsWithheld).toBe(true);

    // Item-scoped server-tier compute row member: omits paramsWithheld.
    const itemServer = byId.get('r_check_item_server_compute');
    expect(itemServer?.params).toBeUndefined();
    expect(Object.hasOwn(itemServer ?? {}, 'paramsWithheld')).toBe(false);

    // Item-scoped redacted row member control: marks paramsWithheld: true.
    const itemRedacted = byId.get('r_check_item_redacted');
    expect(itemRedacted?.params).toBeUndefined();
    expect(itemRedacted?.paramsWithheld).toBe(true);
  });

  it('sets paramsWithheld on gate items when required_in reaches host redaction, but not when it reaches a server-tier compute', () => {
    const requiredIn = (stepId: string): ExprNode => ({
      kind: 'call',
      op: 'required_in',
      args: [str(stepId)],
    });
    const gateSchema: CompiledSchema = {
      schemaId: 'params_gate_required_in_redaction_vs_server_compute',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_redacted_field', primitive: 'string', control: 'text' },
        { fieldId: 'f_seed', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_server_field', primitive: 'integer', control: 'integer' },
        {
          fieldId: 'f_redacted_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_r_id' },
          fields: [
            { fieldId: 'f_r_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_r_secret', primitive: 'string', control: 'text' },
          ],
        },
        {
          fieldId: 'f_server_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_s_id' },
          fields: [
            { fieldId: 'f_s_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_s_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_s_total', primitive: 'integer', control: 'integer' },
          ],
        },
        {
          fieldId: 'f_whole_redacted_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_w_id' },
          fields: [
            { fieldId: 'f_w_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_w_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      layout: [
        {
          kind: 'step',
          stepId: 's_redacted_field',
          titleKey: 'step.redacted_field',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_redacted_field', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 's_server_field',
          titleKey: 'step.server_field',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_server_field', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 's_redacted_item',
          titleKey: 'step.redacted_item',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_redacted_rows', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 's_server_item',
          titleKey: 'step.server_item',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_server_rows', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 's_redacted_array',
          titleKey: 'step.redacted_array',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_whole_redacted_rows', colSpan: 1 }],
        },
      ],
      rules: [
        {
          ruleId: 'r_compute_server_field',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_server_field',
          evaluateOn: 'server',
          expr: { kind: 'call', op: '*', args: [path('f_seed'), int(2)] },
        },
        {
          ruleId: 'r_compute_server_item',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_server_rows',
          targetFieldId: 'f_s_total',
          evaluateOn: 'server',
          expr: { kind: 'call', op: '*', args: [path('$it.f_s_qty'), int(10)] },
        },
        {
          ruleId: 'r_req_redacted_field',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_redacted_field',
          evaluateOn: 'client',
          messageKey: 'm.req',
          expr: bool(true),
        },
        {
          ruleId: 'r_req_server_field',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_server_field',
          evaluateOn: 'client',
          messageKey: 'm.req',
          expr: bool(true),
        },
        {
          ruleId: 'r_req_redacted_item',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_redacted_rows',
          targetFieldId: 'f_r_secret',
          evaluateOn: 'client',
          messageKey: 'm.req',
          expr: bool(true),
        },
        {
          ruleId: 'r_req_server_item',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_server_rows',
          targetFieldId: 'f_s_total',
          evaluateOn: 'client',
          messageKey: 'm.req',
          expr: bool(true),
        },
        {
          ruleId: 'r_req_redacted_array',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_whole_redacted_rows',
          targetFieldId: 'f_w_note',
          evaluateOn: 'client',
          messageKey: 'm.req',
          expr: bool(true),
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'gate.blocked',
          expr: bool(true),
          gate: {
            hard: true,
            items: [
              {
                itemId: 'g_direct_redacted',
                messageKey: 'gate.item.direct',
                expr: bool(false),
                params: { secret: path('f_redacted_field') },
              },
              {
                itemId: 'g_fold_redacted_field',
                messageKey: 'gate.item.redacted_field',
                expr: bool(false),
                params: { pending: requiredIn('s_redacted_field') },
              },
              {
                itemId: 'g_fold_server_field',
                messageKey: 'gate.item.server_field',
                expr: bool(false),
                params: { pending: requiredIn('s_server_field') },
              },
              {
                itemId: 'g_fold_redacted_item',
                messageKey: 'gate.item.redacted_item',
                expr: bool(false),
                params: { pending: requiredIn('s_redacted_item') },
              },
              {
                itemId: 'g_fold_server_item',
                messageKey: 'gate.item.server_item',
                expr: bool(false),
                params: { pending: requiredIn('s_server_item') },
              },
              {
                itemId: 'g_fold_redacted_array',
                messageKey: 'gate.item.redacted_array',
                expr: bool(false),
                params: { pending: requiredIn('s_redacted_array') },
              },
            ],
          },
        },
      ],
    };

    const report = evaluate(
      gateSchema,
      {
        values: {
          f_seed: 3,
          f_redacted_rows: [{ f_r_id: 'r1', f_r_secret: 'classified' }],
          f_server_rows: [{ f_s_id: 's1', f_s_qty: 4 }],
          f_whole_redacted_rows: [{ f_w_id: 'w1', f_w_note: 'held' }],
        },
        redacted: [
          { fieldId: 'f_redacted_field' },
          { fieldId: 'f_r_secret', rowKey: 'r1' },
          { fieldId: 'f_whole_redacted_rows' },
        ],
      },
      { tier: 'client' },
    );
    expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);

    const gateReport = report.gates?.['r_gate'];
    if (gateReport === undefined || !('items' in gateReport)) {
      throw new Error('expected active gate report');
    }
    const itemById = new Map(gateReport.items.map((item) => [item.itemId, item] as const));

    expect(itemById.get('g_direct_redacted')?.params).toBeUndefined();
    expect(itemById.get('g_direct_redacted')?.paramsWithheld).toBe(true);

    expect(itemById.get('g_fold_redacted_field')?.params).toBeUndefined();
    expect(itemById.get('g_fold_redacted_field')?.paramsWithheld).toBe(true);

    expect(itemById.get('g_fold_server_field')?.params).toBeUndefined();
    expect(Object.hasOwn(itemById.get('g_fold_server_field') ?? {}, 'paramsWithheld')).toBe(false);

    expect(itemById.get('g_fold_redacted_item')?.params).toBeUndefined();
    expect(itemById.get('g_fold_redacted_item')?.paramsWithheld).toBe(true);

    expect(itemById.get('g_fold_server_item')?.params).toBeUndefined();
    expect(Object.hasOwn(itemById.get('g_fold_server_item') ?? {}, 'paramsWithheld')).toBe(false);

    expect(itemById.get('g_fold_redacted_array')?.params).toBeUndefined();
    expect(itemById.get('g_fold_redacted_array')?.paramsWithheld).toBe(true);
  });

  it('sets paramsWithheld consistently for 0, 1, and 2-row container-redacted arrays when required_in reads a cached item rule', () => {
    const requiredIn = (stepId: string): ExprNode => ({
      kind: 'call',
      op: 'required_in',
      args: [str(stepId)],
    });
    const compiled: CompiledSchema = {
      schemaId: 'params_cached_container_redacted_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_id' },
          fields: [
            { fieldId: 'f_id', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      layout: [
        {
          kind: 'step',
          stepId: 's_rows',
          titleKey: 'step.rows',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
        },
      ],
      rules: [
        // Server-tier rule short-circuits to a single whole-array DEFERRED on the client without
        // reading the array; required_in must still treat a 1-row container-redacted array as a
        // whole-array redaction (matching 0-row and 2-row arrays) rather than tagging it with a
        // synthetic row key.
        {
          ruleId: 'r_req_note',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          evaluateOn: 'server',
          messageKey: 'm.req',
          expr: bool(true),
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'gate.blocked',
          expr: bool(true),
          gate: {
            hard: true,
            items: [
              {
                itemId: 'g_rows',
                messageKey: 'gate.item.rows',
                expr: bool(false),
                params: { pending: requiredIn('s_rows') },
              },
            ],
          },
        },
      ],
    };

    for (const rows of [
      [],
      [{ f_id: 'r1', f_note: 'one' }],
      [
        { f_id: 'r1', f_note: 'one' },
        { f_id: 'r2', f_note: 'two' },
      ],
    ]) {
      const report = evaluate(
        compiled,
        {
          values: { f_rows: rows },
          redacted: [{ fieldId: 'f_rows' }],
        },
        { tier: 'client' },
      );
      const gateReport = report.gates?.['r_gate'];
      if (gateReport === undefined || !('items' in gateReport)) {
        throw new Error('expected active gate report');
      }
      const item = gateReport.items.find((entry) => entry.itemId === 'g_rows');
      expect(item?.params, `rowCount=${String(rows.length)}`).toBeUndefined();
      expect(item?.paramsWithheld, `rowCount=${String(rows.length)}`).toBe(true);
    }
  });

  it('keeps paramsWithheld invariant to rule declaration order for cached required_in and rule_ok folds while omitting it for server-tier compute folds', () => {
    const foldFields = [
      { fieldId: 'f_redacted', primitive: 'string', control: 'text' },
      { fieldId: 'f_seed', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_server_val', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_target', primitive: 'string', control: 'text' },
      { fieldId: 'f_server_target', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_id' },
        fields: [
          { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
          { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
        ],
      },
    ] as const;
    const foldLayout = [
      {
        kind: 'step',
        stepId: 's_redacted',
        titleKey: 'step.redacted',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_target', colSpan: 1 }],
      },
      {
        kind: 'step',
        stepId: 's_server',
        titleKey: 'step.server',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_server_target', colSpan: 1 }],
      },
    ] as const;

    const redactedCondition: ExprNode = {
      kind: 'compare',
      op: '>=',
      args: [{ kind: 'call', op: 'len', args: [path('f_redacted')] }, int(1)],
    };
    const serverComputeCondition: ExprNode = {
      kind: 'compare',
      op: '>',
      args: [path('f_server_val'), int(0)],
    };
    const rowSecretCondition: ExprNode = {
      kind: 'compare',
      op: '>=',
      args: [{ kind: 'call', op: 'len', args: [path('$it.f_row_secret')] }, int(1)],
    };

    const serverComputeRule = {
      ruleId: 'r_compute_server',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_server_val',
      evaluateOn: 'server',
      expr: { kind: 'call', op: '*', args: [path('f_seed'), int(2)] },
    } as const;
    const requiredRedacted = {
      ruleId: 'r_req_redacted',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_target',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'required.target',
      expr: redactedCondition,
    } as const;
    const requiredServer = {
      ruleId: 'r_req_server',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_server_target',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'required.server_target',
      expr: serverComputeCondition,
    } as const;
    const validateRedacted = {
      ruleId: 'r_check_redacted',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_target',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.target',
      expr: redactedCondition,
    } as const;
    const validateServer = {
      ruleId: 'r_check_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_server_target',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.server_target',
      expr: serverComputeCondition,
    } as const;
    const validateItemRedacted = {
      ruleId: 'r_item_redacted',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row_secret',
      expr: rowSecretCondition,
    } as const;

    const gateWithParam = (param: ExprNode) =>
      ({
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'gate.blocked',
        expr: bool(true),
        gate: {
          hard: true,
          items: [
            {
              itemId: 'g_fold',
              messageKey: 'gate.item.fold',
              expr: bool(false),
              params: { pending: param },
            },
          ],
        },
      }) as const;

    const evalGateItem = (rules: CompiledSchema['rules']) => {
      const foldSchema: CompiledSchema = {
        schemaId: 'params_withheld_fold_order',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [...foldFields],
        layout: [...foldLayout],
        rules: [...(rules ?? [])],
      };
      const report = evaluate(
        foldSchema,
        {
          values: {
            f_seed: 3,
            f_target: 'x',
            f_server_target: 'y',
            f_rows: [{ f_row_id: 'r1', f_row_secret: 'classified' }],
          },
          redacted: [{ fieldId: 'f_redacted' }, { fieldId: 'f_row_secret', rowKey: 'r1' }],
        },
        { tier: 'client' },
      );
      expect(REPORT_VALIDATOR.validate(report).valid).toBe(true);
      const gateReport = report.gates?.['r_gate'];
      if (gateReport === undefined || !('items' in gateReport)) {
        throw new Error('expected active gate report');
      }
      return gateReport.items.find((item) => item.itemId === 'g_fold');
    };

    const reqRedactedGate = gateWithParam({
      kind: 'call',
      op: 'required_in',
      args: [str('s_redacted')],
    });
    expect(evalGateItem([requiredRedacted, reqRedactedGate])?.paramsWithheld).toBe(true);
    expect(evalGateItem([reqRedactedGate, requiredRedacted])?.paramsWithheld).toBe(true);

    const ruleOkRedactedGate = gateWithParam({
      kind: 'call',
      op: 'rule_ok',
      args: [str('r_check_redacted')],
    });
    expect(evalGateItem([validateRedacted, ruleOkRedactedGate])?.paramsWithheld).toBe(true);
    expect(evalGateItem([ruleOkRedactedGate, validateRedacted])?.paramsWithheld).toBe(true);

    const ruleOkItemRedactedGate = gateWithParam({
      kind: 'call',
      op: 'rule_ok',
      args: [str('r_item_redacted')],
    });
    expect(evalGateItem([validateItemRedacted, ruleOkItemRedactedGate])?.paramsWithheld).toBe(true);
    expect(evalGateItem([ruleOkItemRedactedGate, validateItemRedacted])?.paramsWithheld).toBe(true);

    // Server-tier compute control: both declaration orders omit paramsWithheld.
    const reqServerGate = gateWithParam({
      kind: 'call',
      op: 'required_in',
      args: [str('s_server')],
    });
    const reqServerFoldedFirst = evalGateItem([serverComputeRule, requiredServer, reqServerGate]);
    const reqServerGateFirst = evalGateItem([serverComputeRule, reqServerGate, requiredServer]);
    expect(reqServerFoldedFirst?.params).toBeUndefined();
    expect(Object.hasOwn(reqServerFoldedFirst ?? {}, 'paramsWithheld')).toBe(false);
    expect(reqServerGateFirst?.params).toBeUndefined();
    expect(Object.hasOwn(reqServerGateFirst ?? {}, 'paramsWithheld')).toBe(false);

    const ruleOkServerGate = gateWithParam({
      kind: 'call',
      op: 'rule_ok',
      args: [str('r_check_server')],
    });
    const ruleOkServerFoldedFirst = evalGateItem([
      serverComputeRule,
      validateServer,
      ruleOkServerGate,
    ]);
    const ruleOkServerGateFirst = evalGateItem([
      serverComputeRule,
      ruleOkServerGate,
      validateServer,
    ]);
    expect(ruleOkServerFoldedFirst?.params).toBeUndefined();
    expect(Object.hasOwn(ruleOkServerFoldedFirst ?? {}, 'paramsWithheld')).toBe(false);
    expect(ruleOkServerGateFirst?.params).toBeUndefined();
    expect(Object.hasOwn(ruleOkServerGateFirst ?? {}, 'paramsWithheld')).toBe(false);
  });
});

describe('an authored parameter-free withheld alternate', () => {
  const schema: CompiledSchema = {
    schemaId: 'params_withheld_alternates',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_pin', primitive: 'string', control: 'password' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_mask', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_mode',
        primitive: 'string',
        control: 'select',
        options: [
          {
            code: 'fast',
            labelKey: 'opt.fast',
            availableWhen: bool(false),
            unavailableMessageKey: 'opt.fast.unavailable',
            unavailableParams: { pin: path('f_pin') },
            unavailableWithheldMessageKey: 'opt.fast.withheld',
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_pin',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_pin',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.pin',
        withheldMessageKey: 'validate.pin.withheld',
        expr: pinLengthAtLeast('f_pin', 12),
        params: { entered: path('f_pin') },
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'gate.plain',
        expr: bool(true),
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_pin',
              messageKey: 'gate.pin',
              withheldMessageKey: 'gate.pin.withheld',
              params: { pin: path('f_pin') },
              expr: pinLengthAtLeast('f_pin', 12),
            },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.note',
        withheldMessageKey: 'screen.note.withheld',
        params: { note: path('f_note') },
        expr: bool(true),
        referWhen: bool(false),
        reasons: [
          {
            code: 'NOTE_HIDDEN',
            messageKey: 'screen.note.reason',
            withheldMessageKey: 'screen.note.reason.withheld',
            params: { note: path('f_note') },
            when: bool(true),
          },
        ],
      },
      {
        ruleId: 'r_screen_unknown',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.mask',
        withheldMessageKey: 'screen.mask.withheld',
        params: { note: path('f_note') },
        expr: { kind: 'compare', op: '==', args: [path('f_mask'), str('x')] },
      },
    ],
  };

  const withheldInput: EvaluationInput = {
    // `f_mask` is left unfilled rather than masked: an unfilled read is an open question the
    // respondent can answer, so readiness states the screen's own alternate as a check.
    values: { f_pin: SESSION_PIN, f_note: 'session note', f_mode: 'fast' },
    access: [
      { fieldId: 'f_pin', access: 'write_only' },
      { fieldId: 'f_note', access: 'write_only' },
      { fieldId: 'f_mask', access: 'read_write' },
    ],
    sessionWrites: [{ fieldId: 'f_pin' }, { fieldId: 'f_note' }],
  };

  it('selects each authored alternate while keeping paramsWithheld and omitting params', () => {
    const report = evaluate(schema, withheldInput, {});

    const rule = report.rules.find((entry) => entry.ruleId === 'r_pin');
    expect(rule?.messageKey).toBe('validate.pin.withheld');
    expect(rule?.paramsWithheld).toBe(true);
    expect(rule?.params).toBeUndefined();

    const items = report.gates?.['r_gate'];
    if (items === undefined || !('items' in items)) throw new Error('the gate did not report');
    expect(items.items[0]).toMatchObject({
      itemId: 'i_pin',
      messageKey: 'gate.pin.withheld',
      paramsWithheld: true,
    });
    expect(items.items[0]?.params).toBeUndefined();

    expect(report.rules.find((entry) => entry.ruleId === 'r_screen')?.messageKey).toBe(
      'screen.note.withheld',
    );
    expect(report.screens?.['r_screen']?.reasons).toEqual([
      {
        code: 'NOTE_HIDDEN',
        messageKey: 'screen.note.reason.withheld',
        paramsWithheld: true,
      },
    ]);

    const state = describeFormState(schema, withheldInput, {});
    expect(state.fields.find((entry) => entry.fieldId === 'f_mode')?.unavailableOptions).toEqual([
      {
        code: 'fast',
        state: 'unavailable',
        messageKey: 'opt.fast.withheld',
        paramsWithheld: true,
      },
    ]);
    // The screen's own sentence is the evaluated one, not the declaration's primary key.
    expect(state.screens?.find((entry) => entry.screenId === 'r_screen')?.messageKey).toBe(
      'screen.note.withheld',
    );
    expect(state.screens?.find((entry) => entry.screenId === 'r_screen_unknown')?.messageKey).toBe(
      'screen.mask.withheld',
    );
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'screen',
      screenId: 'r_screen_unknown',
      messageKey: 'screen.mask.withheld',
      paramsWithheld: true,
    });
  });

  it('classifies mixed absent and withheld params identically regardless of parameter key order', () => {
    const schemaWithOrder = (params: Readonly<Record<string, ExprNode>>): CompiledSchema => ({
      schemaId: 'params_withheld_mixed_order',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        { fieldId: 'f_missing', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_mixed',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.mixed',
          withheldMessageKey: 'validate.mixed.withheld',
          expr: bool(false),
          params,
        },
      ],
    });

    const writeOnlyFirst = evaluate(
      schemaWithOrder({ pin: path('f_pin'), missing: path('f_missing') }),
      writeOnlyInput({ f_pin: SESSION_PIN }),
      {},
    );
    const missingBeforeWriteOnly = evaluate(
      schemaWithOrder({ missing: path('f_missing'), pin: path('f_pin') }),
      writeOnlyInput({ f_pin: SESSION_PIN }),
      {},
    );
    expect(REPORT_VALIDATOR.validate(writeOnlyFirst).valid).toBe(true);
    expect(REPORT_VALIDATOR.validate(missingBeforeWriteOnly).valid).toBe(true);
    expect(writeOnlyFirst.rules[0]?.paramsWithheld).toBe(true);
    expect(writeOnlyFirst.rules[0]?.messageKey).toBe('validate.mixed.withheld');
    expect(missingBeforeWriteOnly.rules[0]?.paramsWithheld).toBe(true);
    expect(missingBeforeWriteOnly.rules[0]?.messageKey).toBe('validate.mixed.withheld');
    expect(missingBeforeWriteOnly.reportHash).toBe(writeOnlyFirst.reportHash);

    const redactedInput: EvaluationInput = {
      values: {},
      access: [
        { fieldId: 'f_secret', access: 'read_write' },
        { fieldId: 'f_missing', access: 'read_write' },
      ],
      redacted: [{ fieldId: 'f_secret' }],
    };
    const redactedFirst = evaluate(
      schemaWithOrder({ secret: path('f_secret'), missing: path('f_missing') }),
      redactedInput,
      {},
    );
    const missingBeforeRedacted = evaluate(
      schemaWithOrder({ missing: path('f_missing'), secret: path('f_secret') }),
      redactedInput,
      {},
    );
    expect(REPORT_VALIDATOR.validate(redactedFirst).valid).toBe(true);
    expect(REPORT_VALIDATOR.validate(missingBeforeRedacted).valid).toBe(true);
    expect(redactedFirst.rules[0]?.paramsWithheld).toBe(true);
    expect(redactedFirst.rules[0]?.messageKey).toBe('validate.mixed.withheld');
    expect(missingBeforeRedacted.rules[0]?.paramsWithheld).toBe(true);
    expect(missingBeforeRedacted.rules[0]?.messageKey).toBe('validate.mixed.withheld');
    expect(missingBeforeRedacted.reportHash).toBe(redactedFirst.reportHash);
  });

  it('keeps the primary sentence when an argument is missing rather than withheld', () => {
    const input: EvaluationInput = {
      values: {},
      access: [
        { fieldId: 'f_pin', access: 'read_write' },
        { fieldId: 'f_note', access: 'read_write' },
        { fieldId: 'f_mask', access: 'read_write' },
        { fieldId: 'f_mode', access: 'read_write' },
      ],
    };
    const report = evaluate(schema, input, {});

    const rule = report.rules.find((entry) => entry.ruleId === 'r_pin');
    expect(rule?.messageKey).toBe('validate.pin');
    expect(rule?.params).toBeUndefined();
    expect(rule?.paramsWithheld).toBeUndefined();

    const gate = report.gates?.['r_gate'];
    if (gate === undefined || !('items' in gate)) throw new Error('the gate did not report');
    expect(gate.items[0]?.messageKey).toBe('gate.pin');
    expect(gate.items[0]?.paramsWithheld).toBeUndefined();

    expect(report.rules.find((entry) => entry.ruleId === 'r_screen')?.messageKey).toBe(
      'screen.note',
    );
    expect(report.screens?.['r_screen']?.reasons).toEqual([
      { code: 'NOTE_HIDDEN', messageKey: 'screen.note.reason' },
    ]);
    expect(
      describeFormState(schema, input, {}).fields.find((entry) => entry.fieldId === 'f_mode')
        ?.unavailableOptions,
    ).toEqual([{ code: 'fast', state: 'unavailable', messageKey: 'opt.fast.unavailable' }]);
  });

  it('keeps the primary sentence when the arguments resolve', () => {
    const input: EvaluationInput = {
      values: { f_pin: '123456789012', f_note: 'visible note', f_mask: 'x', f_mode: 'fast' },
      access: [
        { fieldId: 'f_pin', access: 'read_write' },
        { fieldId: 'f_note', access: 'read_write' },
        { fieldId: 'f_mask', access: 'read_write' },
      ],
    };
    const report = evaluate(schema, input, {});
    const rule = report.rules.find((entry) => entry.ruleId === 'r_pin');
    expect(rule?.messageKey).toBe('validate.pin');
    expect(rule?.params).toEqual({ entered: '123456789012' });
    expect(Object.hasOwn(rule ?? {}, 'paramsWithheld')).toBe(false);
    expect(report.rules.find((entry) => entry.ruleId === 'r_screen')?.messageKey).toBe(
      'screen.note',
    );
    expect(report.screens?.['r_screen']?.reasons).toEqual([
      { code: 'NOTE_HIDDEN', messageKey: 'screen.note.reason', params: { note: 'visible note' } },
    ]);
    expect(
      describeFormState(schema, input, {}).fields.find((entry) => entry.fieldId === 'f_mode')
        ?.unavailableOptions,
    ).toEqual([
      {
        code: 'fast',
        state: 'unavailable',
        messageKey: 'opt.fast.unavailable',
        params: { pin: '123456789012' },
      },
    ]);
  });
});
