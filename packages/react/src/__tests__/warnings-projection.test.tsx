// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  FormFieldState,
  FormRowState,
  RuleResult,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import {
  FormProvider,
  PreviewFormProvider,
  deriveFormWarnings,
  ruleTargetFieldMapOf,
  useWarnings,
} from '@azx-pbc/axiom-react';
import type { FormHandle, FormWarning, WriteProposal } from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';

afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const fieldPath = (fieldId: string): ExprNode => ({ kind: 'path', path: fieldId });
const integer = (value: number): ExprNode => ({
  kind: 'literal',
  domain: 'integer',
  value,
});
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

/**
 * One artifact whose warning rules exercise every branch of the projection: hidden fields and
 * arrays, hidden item rows, record-scoped warnings, both non-blocking screen outcomes, gate item
 * warnings and the gate-level fallback, with readable and withheld message parameters.
 */
const WARNING_SCHEMA: CompiledSchema = {
  schemaId: 'react_warnings_projection',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_limit', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
    {
      fieldId: 'f_hidden_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_hidden_key' },
      fields: [
        { fieldId: 'f_hidden_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_hidden_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_field_warn',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.field',
      params: { seed: fieldPath('f_limit') },
      expr: {
        kind: 'compare',
        op: '>',
        args: [fieldPath('f_limit'), integer(100)],
      },
    },
    {
      ruleId: 'r_hidden_field_warn',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_hidden',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.hidden.field',
      expr: FALSE,
    },
    {
      ruleId: 'r_array_warn',
      kind: 'validate',
      scope: 'array',
      fieldId: 'f_rows',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.array',
      expr: FALSE,
    },
    {
      ruleId: 'r_hidden_array_warn',
      kind: 'validate',
      scope: 'array',
      fieldId: 'f_hidden_rows',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.hidden.array',
      expr: FALSE,
    },
    {
      ruleId: 'r_item_warn',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.item',
      params: { seed: fieldPath('f_limit') },
      expr: {
        kind: 'compare',
        op: '<=',
        args: [fieldPath('$it.f_qty'), integer(0)],
      },
    },
    {
      ruleId: 'r_record_warn',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.record',
      params: { seed: fieldPath('f_limit') },
      expr: {
        kind: 'and',
        args: [
          {
            kind: 'compare',
            op: '<=',
            args: [fieldPath('f_limit'), integer(100)],
          },
          {
            kind: 'compare',
            op: '!=',
            args: [fieldPath('f_note'), string('trigger')],
          },
        ],
      },
    },
    {
      ruleId: 'r_withheld_warn',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.withheld',
      params: { seed: fieldPath('f_secret') },
      expr: FALSE,
    },
    {
      ruleId: 'r_screen_fail',
      kind: 'screen',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.screen.fail',
      params: { seed: fieldPath('f_secret') },
      expr: FALSE,
      reasons: [
        {
          code: 'limit_reached',
          messageKey: 'warn.screen.reason',
          when: TRUE,
          params: { seed: fieldPath('f_limit') },
        },
      ],
    },
    {
      ruleId: 'r_screen_refer',
      kind: 'screen',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.screen.refer',
      params: { seed: fieldPath('f_limit') },
      expr: TRUE,
      referWhen: TRUE,
    },
    {
      ruleId: 'r_screen_block',
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'block.screen',
      expr: FALSE,
    },
    {
      ruleId: 'r_gate_warn',
      kind: 'gate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.gate',
      expr: TRUE,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_fail',
            messageKey: 'warn.gate.item',
            params: { seed: fieldPath('f_limit') },
            expr: FALSE,
          },
          {
            itemId: 'i_withheld',
            messageKey: 'warn.gate.withheld',
            params: { seed: fieldPath('f_secret') },
            expr: FALSE,
          },
          {
            itemId: 'i_pass',
            messageKey: 'warn.gate.pass',
            expr: TRUE,
          },
        ],
      },
    },
    {
      ruleId: 'r_gate_fallback',
      kind: 'gate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'warn.gate.fallback',
      expr: FALSE,
      gate: {
        hard: false,
        items: [{ itemId: 'i_ok', messageKey: 'warn.gate.ok', expr: TRUE }],
      },
    },
  ],
  messages: {
    'warn.field': { en: 'A seed warning' },
    'warn.hidden.field': { en: 'A hidden field warning' },
    'warn.array': { en: 'An array warning' },
    'warn.hidden.array': { en: 'A hidden array warning' },
    'warn.item': { en: 'An item warning' },
    'warn.record': { en: 'A record warning' },
    'warn.withheld': { en: 'A withheld warning' },
    'warn.screen.fail': { en: 'A screen failure' },
    'warn.screen.refer': { en: 'A screen referral' },
    'warn.screen.reason': { en: 'A screen reason' },
    'block.screen': { en: 'A blocking screen' },
    'warn.gate': { en: 'A gate warning' },
    'warn.gate.item': { en: 'A gate item warning' },
    'warn.gate.withheld': { en: 'A withheld gate item warning' },
    'warn.gate.pass': { en: 'A passing gate item' },
    'warn.gate.fallback': { en: 'A gate fallback warning' },
    'warn.gate.ok': { en: 'A passing gate item' },
  },
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_limit', access: 'read_write' },
  { fieldId: 'f_secret', access: 'masked' },
  { fieldId: 'f_hidden', access: 'hidden' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_qty', rowKey: 'r2', access: 'hidden' },
  { fieldId: 'f_hidden_rows', access: 'hidden' },
  { fieldId: 'f_hidden_key', access: 'read_write' },
  { fieldId: 'f_hidden_qty', access: 'read_write' },
];

const VALUES: Readonly<Record<string, WireValue>> = {
  f_note: 'trigger',
  f_limit: 1,
  f_secret: 50,
  f_hidden: 'secret',
  f_rows: [
    { f_key: 'r1', f_qty: 1 },
    { f_key: 'r2', f_qty: 10 },
  ],
  f_hidden_rows: [{ f_hidden_key: 'h1', f_hidden_qty: 1 }],
};

/** One rule that maps to exactly one binding, and one that maps to none or several. */
const TARGET_RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_field',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_only',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'm.one',
    expr: TRUE,
  },
  {
    ruleId: 'r_item_target',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_member',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'm.one',
    expr: TRUE,
  },
  {
    ruleId: 'r_item_row',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'm.one',
    expr: TRUE,
  },
  {
    ruleId: 'r_single_list',
    kind: 'visible',
    scope: 'record',
    fieldIds: ['f_listed'],
    evaluateOn: 'client',
    expr: TRUE,
  },
  {
    ruleId: 'r_multi_list',
    kind: 'visible',
    scope: 'record',
    fieldIds: ['f_left', 'f_right'],
    evaluateOn: 'client',
    expr: TRUE,
  },
  {
    ruleId: 'r_record',
    kind: 'validate',
    scope: 'record',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'm.one',
    expr: TRUE,
  },
];

describe('headless warning projection', () => {
  it('matches useWarnings() for compiled and preview sessions and the runtime FormState', () => {
    let compiledWarnings: readonly FormWarning[] = [];
    function WarningReader(): ReactElement {
      compiledWarnings = useWarnings();
      return <span />;
    }

    const compiledView = render(
      <FormProvider compiled={WARNING_SCHEMA} initialValues={VALUES} access={ACCESS}>
        <WarningReader />
      </FormProvider>,
    );
    compiledView.unmount();

    const runtimeState = describeFormState(WARNING_SCHEMA, { values: VALUES, access: ACCESS });
    const fromRuntime = deriveFormWarnings(runtimeState, {
      ruleTargets: ruleTargetFieldMapOf(WARNING_SCHEMA),
    });
    expect(fromRuntime).toEqual(compiledWarnings);

    const source = previewSource(WARNING_SCHEMA);
    const previewState = source
      .createPreviewEngine({ input: { values: VALUES, access: ACCESS } })
      .getFormState();
    const fromPreviewState = deriveFormWarnings(previewState, {
      ruleTargets: ruleTargetFieldMapOf(WARNING_SCHEMA),
    });
    expect(fromPreviewState).toEqual(compiledWarnings);

    let previewWarnings: readonly FormWarning[] = [];
    function PreviewWarningReader(): ReactElement {
      previewWarnings = useWarnings();
      return <span />;
    }

    render(
      <PreviewFormProvider preview={source} initialValues={VALUES} access={ACCESS}>
        <PreviewWarningReader />
      </PreviewFormProvider>,
    );
    expect(previewWarnings).toEqual(fromRuntime);
  });

  it('filters hidden targets and rows and preserves record, screen, and gate warnings', () => {
    const formState = describeFormState(WARNING_SCHEMA, { values: VALUES, access: ACCESS });
    const warnings = deriveFormWarnings(formState, {
      ruleTargets: ruleTargetFieldMapOf(WARNING_SCHEMA),
    });

    expect(Object.isFrozen(warnings)).toBe(true);
    for (const warning of warnings) {
      expect(Object.isFrozen(warning)).toBe(true);
    }

    const validateIds = warnings
      .filter((warning) => warning.kind === 'validate')
      .map((warning) => warning.ruleId);
    expect(validateIds).toEqual([
      'r_array_warn',
      'r_field_warn',
      'r_item_warn',
      'r_record_warn',
      'r_withheld_warn',
    ]);
    expect(validateIds).not.toContain('r_hidden_field_warn');
    expect(validateIds).not.toContain('r_hidden_array_warn');

    const itemWarning = warnings.find(
      (warning) => warning.kind === 'validate' && warning.ruleId === 'r_item_warn',
    );
    expect(itemWarning).toEqual({
      kind: 'validate',
      ruleId: 'r_item_warn',
      scope: 'item',
      severity: 'warn',
      messageKey: 'warn.item',
      fieldId: 'f_qty',
      rowKey: 'r1',
      fields: [{ fieldId: 'f_limit' }, { fieldId: 'f_qty', rowKey: 'r1' }, { fieldId: 'f_rows' }],
      params: { seed: 1 },
    });

    const recordWarning = warnings.find(
      (warning) => warning.kind === 'validate' && warning.ruleId === 'r_record_warn',
    );
    if (recordWarning?.kind !== 'validate') expect.unreachable('record warning must be present');
    expect(recordWarning.params).toEqual({ seed: 1 });
    expect(recordWarning.fields).toEqual([{ fieldId: 'f_limit' }, { fieldId: 'f_note' }]);
    expect(Object.isFrozen(recordWarning.fields)).toBe(true);
    for (const ref of recordWarning.fields ?? []) expect(Object.isFrozen(ref)).toBe(true);

    const withheldWarning = warnings.find(
      (warning) => warning.kind === 'validate' && warning.ruleId === 'r_withheld_warn',
    );
    expect(withheldWarning).toEqual({
      kind: 'validate',
      ruleId: 'r_withheld_warn',
      scope: 'field',
      severity: 'warn',
      messageKey: 'warn.withheld',
      fieldId: 'f_note',
      fields: [{ fieldId: 'f_secret' }],
      paramsWithheld: true,
    });

    const screens = warnings.filter((warning) => warning.kind === 'screen');
    expect(screens).toEqual([
      {
        kind: 'screen',
        screenId: 'r_screen_fail',
        severity: 'warn',
        outcome: 'SCREEN_FAIL',
        messageKey: 'warn.screen.fail',
        paramsWithheld: true,
        reasons: [
          {
            code: 'limit_reached',
            messageKey: 'warn.screen.reason',
            params: { seed: 1 },
          },
        ],
      },
      {
        kind: 'screen',
        screenId: 'r_screen_refer',
        severity: 'warn',
        outcome: 'SCREEN_REFER',
        messageKey: 'warn.screen.refer',
        params: { seed: 1 },
        reasons: [],
      },
    ]);
    for (const warning of screens) {
      expect(Object.isFrozen(warning.reasons)).toBe(true);
      for (const reason of warning.reasons) expect(Object.isFrozen(reason)).toBe(true);
    }

    const gates = warnings.filter((warning) => warning.kind === 'gate');
    expect(gates).toEqual([
      {
        kind: 'gate',
        gateId: 'r_gate_warn',
        itemId: 'i_fail',
        severity: 'warn',
        messageKey: 'warn.gate.item',
        params: { seed: 1 },
      },
      {
        kind: 'gate',
        gateId: 'r_gate_warn',
        itemId: 'i_withheld',
        severity: 'warn',
        messageKey: 'warn.gate.withheld',
        paramsWithheld: true,
      },
      {
        kind: 'gate',
        gateId: 'r_gate_fallback',
        itemId: 'r_gate_fallback',
        severity: 'warn',
        messageKey: 'r_gate_fallback',
      },
    ]);
  });

  it('filters an item warning naming a row the derived fields do not carry', () => {
    const rows: readonly FormRowState[] = [
      {
        rowKey: 'r1',
        access: 'read_write',
        value: { kind: 'absent' },
        computation: { kind: 'none' },
        required: false,
        enabled: true,
        fillable: false,
        missingRequired: 'satisfied',
        messages: [],
      },
    ];
    const fields: readonly FormFieldState[] = [
      {
        fieldId: 'f_qty',
        path: ['f_rows', 'f_qty'],
        primitive: 'integer',
        access: 'read_write',
        visible: true,
        enabled: true,
        required: false,
        writable: true,
        fillable: true,
        systemComputed: false,
        value: { kind: 'absent' },
        computation: { kind: 'none' },
        missingRequired: 'satisfied',
        messages: [],
        rows,
      },
    ];
    const result = (ruleId: string, rowKey: string): RuleResult => ({
      ruleId,
      ruleHash: 'hash',
      kind: 'validate',
      scope: 'item',
      severity: 'warn',
      evaluateOn: 'client',
      status: 'FAIL',
      messageKey: `warn.${ruleId}`,
      rowKey,
    });
    const warnings = deriveFormWarnings(
      {
        report: {
          rules: [result('r_absent', 'r_missing'), result('r_present', 'r1')],
        },
        fields,
        gates: [],
        screens: [],
      },
      {
        ruleTargets: new Map([
          ['r_absent', 'f_qty'],
          ['r_present', 'f_qty'],
        ]),
      },
    );

    expect(
      warnings.map((warning) => (warning.kind === 'validate' ? warning.ruleId : warning.kind)),
    ).toEqual(['r_present']);
  });

  it('maps single-target rules and omits zero- and multi-target rules', () => {
    expect([...ruleTargetFieldMapOf({ rules: TARGET_RULES })]).toEqual([
      ['r_field', 'f_only'],
      ['r_item_target', 'f_member'],
      ['r_item_row', 'f_rows'],
      ['r_single_list', 'f_listed'],
    ]);
    expect([...ruleTargetFieldMapOf({})]).toEqual([]);
  });
});

describe('committed handle warnings', () => {
  const STAGED_SCHEMA: CompiledSchema = {
    schemaId: 'react_warnings_staged_handle',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    rules: [
      {
        ruleId: 'r_warn_long',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'warn.long',
        expr: {
          kind: 'compare',
          op: '!=',
          args: [fieldPath('f_note'), string('warn-long')],
        },
      },
      {
        ruleId: 'r_short',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'block.short',
        expr: {
          kind: 'compare',
          op: '<=',
          args: [{ kind: 'call', op: 'len', args: [fieldPath('f_note')] }, integer(3)],
        },
        suggests: [
          {
            labelKey: 'suggest.short',
            operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: string('ok') }],
          },
        ],
      },
    ],
    messages: {
      'warn.long': { en: 'The note is long' },
      'block.short': { en: 'The note is too long' },
    },
  };
  const STAGED_ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_note', access: 'read_write' }];

  it('matches useWarnings(), performs zero seals, and ignores staged unapplied proposals', () => {
    const sealsBefore = sealsPerformed();
    const handleRef = createRef<FormHandle>();
    let latest: readonly FormWarning[] = [];
    let staged: WriteProposal | undefined;

    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    render(
      <FormProvider
        compiled={STAGED_SCHEMA}
        initialValues={{ f_note: 'ok' }}
        access={STAGED_ACCESS}
        handleRef={handleRef}
        onWriteProposed={(proposal) => {
          staged = proposal;
        }}
      >
        <WarningReader />
      </FormProvider>,
    );

    const handle = handleRef.current;
    if (handle === null) expect.unreachable('handle must be available');
    expect(handle.getWarnings()).toEqual([]);
    expect(handle.getWarnings()).toEqual(latest);
    expect(sealsPerformed()).toBe(sealsBefore);

    act(() => {
      handle.setValue('f_note', 'warn-long');
    });
    expect(staged).toBeDefined();
    expect(handle.getWarnings()).toEqual([]);
    expect(handle.getWarnings()).toEqual(latest);
    expect(sealsPerformed()).toBe(sealsBefore);

    act(() => {
      if (staged !== undefined) handle.discardProposal(staged);
    });
    expect(handle.getWarnings()).toEqual([]);
    expect(latest).toEqual([]);
    expect(sealsPerformed()).toBe(sealsBefore);
  });

  it('updates the committed snapshot and stays seal-free after a committed write', () => {
    const sealsBefore = sealsPerformed();
    const handleRef = createRef<FormHandle>();
    let latest: readonly FormWarning[] = [];

    function WarningReader(): ReactElement {
      latest = useWarnings();
      return <span />;
    }

    render(
      <FormProvider
        compiled={STAGED_SCHEMA}
        initialValues={{ f_note: 'ok' }}
        access={STAGED_ACCESS}
        handleRef={handleRef}
      >
        <WarningReader />
      </FormProvider>,
    );

    act(() => {
      handleRef.current?.setValue('f_note', 'warn-long');
    });

    expect(handleRef.current?.getWarnings()).toEqual(latest);
    expect(latest).toEqual([
      {
        kind: 'validate',
        ruleId: 'r_warn_long',
        scope: 'field',
        severity: 'warn',
        messageKey: 'warn.long',
        fieldId: 'f_note',
        fields: [{ fieldId: 'f_note' }],
      },
    ]);
    expect(sealsPerformed()).toBe(sealsBefore);
  });
});
