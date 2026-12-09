// @vitest-environment jsdom
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import {
  ConditionEditor,
  DEFAULT_CONDITION_EDITOR_LABELS,
  DEFAULT_REFERENCE_PICKER_LABELS,
  DEFAULT_RULE_BUILDER_LABELS,
  DEFAULT_RULE_LIST_LABELS,
  DEFAULT_RULE_MESSAGE_LABELS,
  DEFAULT_VALIDATION_EDITOR_LABELS,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
  commandsForInspectorChange,
  commandsForRule,
  defaultConditionDraft,
  defaultValidationDraft,
  referenceIndex,
  ruleSentence,
} from '@azx-pbc/axiom-form-builder';
import type {
  EmittedRule,
  FieldReference,
  InspectorChange,
  ReadableRule,
  ReferableField,
  RuleBuilderProps,
  RuleContext,
  RuleField,
  RuleTable,
  RuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { mergeDefined } from '../merge-defined.js';
import { compileGuardSource } from '../rules/expression.js';
import { ruleBuilderBuild } from '../rules/templates.js';

afterEach(cleanup);

function minimalDocument(): AuthoringDocument {
  return {
    schemaId: 'form_builder_eopt',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.f_name' },
      { fieldId: 'f_amount', primitive: 'integer', control: 'integer', labelKey: 'field.f_amount' },
    ],
    layout: [
      { kind: 'field', fieldId: 'f_name' },
      { kind: 'field', fieldId: 'f_amount' },
    ],
    messages: {
      'field.f_name': { en: 'Name' },
      'field.f_amount': { en: 'Amount' },
    },
  };
}

describe('mergeDefined and explicit-undefined override preservation', () => {
  it('preserves defaults when override keys are explicitly undefined and applies defined values including falsy ones', () => {
    const defaults = {
      cancel: 'Cancel',
      save: 'Save',
      count: 3,
      enabled: true,
    };

    expect(mergeDefined(defaults, undefined)).toBe(defaults);
    expect(mergeDefined(defaults, { cancel: undefined, save: 'Commit' })).toEqual({
      cancel: 'Cancel',
      save: 'Commit',
      count: 3,
      enabled: true,
    });
    expect(mergeDefined(defaults, { cancel: '', count: 0, enabled: false })).toEqual({
      cancel: '',
      save: 'Save',
      count: 0,
      enabled: false,
    });

    // Inherited properties on an override prototype are ignored.
    const proto = { cancel: 'Inherited' };
    const inherited = Object.assign(Object.create(proto) as Record<string, unknown>, {
      save: 'Own Save',
    });
    expect(mergeDefined(defaults, inherited)).toEqual({
      cancel: 'Cancel',
      save: 'Own Save',
      count: 3,
      enabled: true,
    });

    // An own `__proto__` entry on overrides must not alter the merged object's prototype.
    const maliciousProto = { polluted: 'yes' };
    const withOwnProto = Object.defineProperty(
      { save: 'Guarded Save' } as Record<string, unknown>,
      '__proto__',
      { value: maliciousProto, enumerable: true, configurable: true },
    );
    const guarded = mergeDefined(defaults, withOwnProto);
    expect(guarded).toEqual({
      cancel: 'Cancel',
      save: 'Guarded Save',
      count: 3,
      enabled: true,
    });
    expect(Object.getPrototypeOf(guarded)).toBe(Object.prototype);
    expect('polluted' in guarded).toBe(false);
  });

  it('preserves default labels across every form-builder component when explicit undefined keys are passed', () => {
    const context: RuleContext = {
      fields: [
        { fieldId: 'f_name', label: 'Name', primitive: 'string' },
        { fieldId: 'f_amount', label: 'Amount', primitive: 'integer' },
      ],
    };

    render(
      <ReferencePicker
        fields={context.fields}
        labels={{ label: undefined, placeholder: 'Find field' }}
        onPick={() => {}}
      />,
    );
    expect(screen.getByLabelText(DEFAULT_REFERENCE_PICKER_LABELS.label)).toBeDefined();
    expect(screen.getByPlaceholderText('Find field')).toBeDefined();
    cleanup();

    render(
      <RuleMessageEditor
        messageKey="rule.r_check"
        catalogue={{ locales: ['en'], defaultLocale: 'en', messages: {} }}
        labels={{ title: undefined, messageKey: 'Key name' }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('heading', { name: DEFAULT_RULE_MESSAGE_LABELS.title })).toBeDefined();
    expect(screen.getByText('Key name')).toBeDefined();
    cleanup();

    render(
      <ConditionEditor
        value={defaultConditionDraft(context)}
        context={context}
        labels={{ condition: undefined, mode: 'Combinator' }}
        validationLabels={{ field: undefined, operator: 'Comparison' }}
        onChange={() => {}}
      />,
    );
    expect(
      screen.getByRole('group', { name: DEFAULT_CONDITION_EDITOR_LABELS.condition }),
    ).toBeDefined();
    expect(screen.getByLabelText('Combinator')).toBeDefined();
    expect(screen.getByLabelText(DEFAULT_VALIDATION_EDITOR_LABELS.field)).toBeDefined();
    expect(screen.getByLabelText('Comparison')).toBeDefined();
    cleanup();

    render(
      <ValidationEditor
        value={defaultValidationDraft('f_amount', 'greater_than')}
        context={context}
        labels={{ field: undefined, operator: undefined, value: 'Threshold' }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByLabelText(DEFAULT_VALIDATION_EDITOR_LABELS.field)).toBeDefined();
    expect(screen.getByLabelText(DEFAULT_VALIDATION_EDITOR_LABELS.operator)).toBeDefined();
    expect(screen.getByLabelText('Threshold')).toBeDefined();
    cleanup();

    render(
      <RuleList
        rules={[]}
        context={context}
        labels={{ empty: undefined }}
        sentenceLabels={{ check: undefined }}
      />,
    );
    expect(screen.getByText(DEFAULT_RULE_LIST_LABELS.empty)).toBeDefined();
    cleanup();

    render(
      <RuleList
        rules={[
          {
            ruleId: 'r_amt',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_amount',
            expr: 'f_amount > 0',
          },
        ]}
        context={context}
        labels={{ advanced: undefined }}
        sentenceLabels={{ check: undefined }}
      />,
    );
    expect(screen.getByText('Check Amount is greater than 0')).toBeDefined();
    expect(screen.getByText(DEFAULT_RULE_LIST_LABELS.advanced)).toBeDefined();
    cleanup();

    render(
      <RuleBuilder
        value={{ template: 'require', fieldId: 'f_name' }}
        context={context}
        labels={{ template: undefined, commit: undefined }}
        sentenceLabels={{ required: undefined }}
        onChange={() => {}}
        onCommit={() => {}}
      />,
    );
    expect(screen.getByLabelText(DEFAULT_RULE_BUILDER_LABELS.template)).toBeDefined();
    expect(screen.getByRole('button', { name: DEFAULT_RULE_BUILDER_LABELS.commit })).toBeDefined();
    expect(screen.getByText('Require Name')).toBeDefined();
  });

  it('preserves default generatedText and notes in commandsForInspectorChange when explicit undefined is passed', () => {
    const doc = minimalDocument();
    const store = createAuthoringStore(doc);

    const required = commandsForInspectorChange(
      store.getState().document,
      { kind: 'required', fieldId: 'f_name', required: true, messageKey: 'f_name.required' },
      'en',
      {
        generatedText: { required: undefined },
        notes: { missingField: undefined },
      },
    );
    expect(required.commands).toContainEqual({
      kind: 'setMessageText',
      messageKey: 'f_name.required',
      locale: 'en',
      text: 'This field is required.',
    });

    const missing = commandsForInspectorChange(
      store.getState().document,
      { kind: 'money', fieldId: 'f_unknown', currency: 'USD', scale: 2 },
      'en',
      { notes: { missingField: undefined } },
    );
    expect(missing.commands).toEqual([]);
    expect(missing.note).toBe('That question is no longer in the form.');
  });
});

describe('host-constructed descriptors under exactOptionalPropertyTypes', () => {
  it('accepts explicit undefined on ReferableField, FieldReference, RuleField, RuleTable, RuleContext, ReadableRule, RuleTemplateDraft, EmittedRule, and InspectorChange.bounds', () => {
    const referable: ReferableField = {
      fieldId: 'f_name',
      label: 'Name',
      pageId: undefined,
      pageLabel: undefined,
      sectionId: undefined,
      sectionLabel: undefined,
    };
    const indexed = referenceIndex([referable]);
    expect(indexed.ordered).toHaveLength(1);

    const explicitRef: FieldReference = {
      fieldId: 'f_name',
      label: 'Name',
      token: '$F1',
      pageLabel: undefined,
      sectionLabel: undefined,
    };
    expect(explicitRef.token).toBe('$F1');

    const ruleField: RuleField = {
      fieldId: 'f_lines',
      label: 'Lines',
      primitive: 'array',
      pageId: undefined,
      pageLabel: undefined,
      sectionId: undefined,
      sectionLabel: undefined,
      currency: undefined,
      scale: undefined,
      itemPrimitive: undefined,
      optionCodes: undefined,
      deprecated: undefined,
      columns: [
        {
          fieldId: 'f_qty',
          label: 'Quantity',
          primitive: 'integer',
          currency: undefined,
          scale: undefined,
        },
      ],
    };
    const scalarField: RuleField = {
      fieldId: 'f_amount',
      label: 'Amount',
      primitive: 'integer',
      currency: undefined,
      scale: undefined,
      itemPrimitive: undefined,
      columns: undefined,
      optionCodes: undefined,
      deprecated: undefined,
    };
    const ruleTable: RuleTable = {
      tableId: 't_rates',
      label: 'Rates',
      kind: 'decision_table',
      binding: 'behavior',
      hitPolicy: undefined,
      columns: undefined,
    };
    const context: RuleContext = {
      fields: [scalarField, ruleField],
      tables: [ruleTable],
      sections: undefined,
      pathPrefix: undefined,
    };

    const readable: ReadableRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      expr: 'true',
      fieldId: undefined,
      fieldIds: undefined,
      messageKey: undefined,
      severity: undefined,
      gate: {
        hard: true,
        activeWhen: undefined,
        items: [{ itemId: 'i_1', expr: 'f_amount > 0', messageKey: 'gate.r_gate.i_1' }],
      },
    };
    expect(ruleSentence(readable, context)).toBe(
      'Block submission unless Amount is greater than 0',
    );

    const requireDraft: RuleTemplateDraft = {
      template: 'require',
      fieldId: 'f_amount',
      ruleId: undefined,
      messageKey: undefined,
      condition: undefined,
    };
    const formulaDraft: RuleTemplateDraft = {
      template: 'calculate-formula',
      fieldId: 'f_amount',
      source: 'f_amount + 1',
      ruleId: undefined,
      messageKey: undefined,
      overrideFieldId: undefined,
    };
    const checkDraft: RuleTemplateDraft = {
      template: 'check',
      validation: {
        fieldId: 'f_amount',
        operator: 'greater_than',
        operand: { kind: 'value', text: '0' },
      },
      ruleId: undefined,
      messageKey: 'rule.r_check',
      severity: undefined,
    };
    const uniqueDraft: RuleTemplateDraft = {
      template: 'no-duplicate',
      tableFieldId: 'f_lines',
      columnFieldId: 'f_qty',
      ruleId: undefined,
      messageKey: 'rule.r_unique',
      severity: undefined,
    };
    const chooseDraft: RuleTemplateDraft = {
      template: 'choose-from-table',
      fieldId: 'f_amount',
      tableId: 't_rates',
      keyFieldIds: [],
      ruleId: undefined,
      messageKey: 'rule.r_choose',
      outputColumnId: undefined,
      severity: undefined,
    };
    expect(ruleBuilderBuild(requireDraft, context).ready).toBe(true);
    expect(ruleBuilderBuild(formulaDraft, context).ready).toBe(true);
    expect(ruleBuilderBuild(checkDraft, context).ready).toBe(true);
    expect(ruleBuilderBuild(uniqueDraft, context).ready).toBe(true);
    expect(ruleBuilderBuild(chooseDraft, context).ready).toBe(false);

    const emitted: EmittedRule = {
      ruleId: undefined,
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: 'true',
      exprNode: undefined,
      fieldId: undefined,
      fieldIds: undefined,
      overrideFieldId: undefined,
      messageKey: undefined,
      severity: undefined,
      gate: {
        hard: true,
        activeWhen: undefined,
        items: [{ itemId: 'i_1', expr: 'f_amount > 0', messageKey: 'gate.r_gate.i_1' }],
      },
    };
    const ruleCmds = commandsForRule(emitted, 'Amount must be positive.');
    expect(ruleCmds[0]).toMatchObject({ kind: 'addRule', rule: { ruleId: 'r_gate' } });

    const boundsChange: InspectorChange = {
      kind: 'bounds',
      fieldId: 'f_amount',
      bounds: {
        minLength: undefined,
        maxLength: undefined,
        minimum: 1,
        maximum: undefined,
        minItems: undefined,
        maxItems: undefined,
      },
    };
    const boundsOutcome = commandsForInspectorChange(minimalDocument(), boundsChange, 'en');
    expect(boundsOutcome.commands[0]).toMatchObject({
      kind: 'setFieldDeclaration',
      fieldId: 'f_amount',
      declaration: { minimum: 1, minimumMessageKey: 'f_amount.minimum' },
    });
  });

  it('preserves HostMessageProps mutual exclusion so half-paired message props remain a type error', () => {
    const context: RuleContext = {
      fields: [{ fieldId: 'f_name', label: 'Name', primitive: 'string' }],
    };
    const absent: RuleBuilderProps = {
      value: { template: 'require', fieldId: 'f_name' },
      context,
      onChange: () => {},
      messageValue: undefined,
      onMessageChange: undefined,
    };
    const paired: RuleBuilderProps = {
      value: { template: 'require', fieldId: 'f_name' },
      context,
      onChange: () => {},
      messageValue: 'Required.',
      onMessageChange: () => {},
    };
    expect(absent.messageValue).toBeUndefined();
    expect(paired.messageValue).toBe('Required.');

    expectTypeOf<{
      readonly value: RuleTemplateDraft;
      readonly context: RuleContext;
      readonly onChange: (draft: RuleTemplateDraft) => void;
      readonly messageValue: string;
    }>().not.toExtend<RuleBuilderProps>();

    expectTypeOf<{
      readonly value: RuleTemplateDraft;
      readonly context: RuleContext;
      readonly onChange: (draft: RuleTemplateDraft) => void;
      readonly onMessageChange: (message: string) => void;
    }>().not.toExtend<RuleBuilderProps>();
  });
});

describe('compileGuardSource and boolean guard checking', () => {
  const context: RuleContext = {
    fields: [
      { fieldId: 'f_amount', label: 'Amount', primitive: 'integer' },
      { fieldId: 'f_flag', label: 'Flag', primitive: 'boolean' },
      { fieldId: 'f_name', label: 'Name', primitive: 'string' },
      {
        fieldId: 'f_lines',
        label: 'Lines',
        primitive: 'array',
        columns: [{ fieldId: 'f_qty', label: 'Qty', primitive: 'integer' }],
      },
    ],
  };

  it('accepts boolean and null expressions and refuses non-boolean outcomes with TYPE_MISMATCH', () => {
    expect(compileGuardSource('f_amount > 0', context)).toEqual({ ok: true });
    expect(compileGuardSource('f_flag', context)).toEqual({ ok: true });
    expect(compileGuardSource('null', context)).toEqual({ ok: true });

    for (const nonBoolean of ['f_amount + 1', 'f_name', '42', '"text"']) {
      const result = compileGuardSource(nonBoolean, context);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
        expect(result.diagnostics[0]?.expected).toBe('boolean');
      }
    }
  });

  it('checks guard rule templates with boolean expectation while compute templates still admit non-boolean values', () => {
    // Guard templates (required, visible, validate, gate) pass boolean expressions.
    expect(
      ruleBuilderBuild(
        {
          template: 'require',
          fieldId: 'f_name',
          condition: {
            kind: 'predicate',
            predicate: {
              fieldId: 'f_amount',
              operator: 'greater_than',
              operand: { kind: 'value', text: '0' },
            },
          },
        },
        context,
      ).ready,
    ).toBe(true);

    expect(
      ruleBuilderBuild(
        {
          template: 'show-hide',
          mode: 'show',
          target: { kind: 'field', fieldId: 'f_name' },
          condition: {
            kind: 'predicate',
            predicate: {
              fieldId: 'f_flag',
              operator: 'equals',
              operand: { kind: 'value', text: 'true' },
            },
          },
        },
        context,
      ).ready,
    ).toBe(true);

    expect(
      ruleBuilderBuild(
        {
          template: 'block-submission',
          hard: true,
          messageKey: 'gate.submit',
          condition: {
            kind: 'predicate',
            predicate: {
              fieldId: 'f_amount',
              operator: 'greater_than',
              operand: { kind: 'value', text: '0' },
            },
          },
        },
        context,
      ).ready,
    ).toBe(true);

    // Value/compute templates still compile integer/arithmetic expressions without boolean refusal.
    expect(
      ruleBuilderBuild(
        { template: 'calculate-formula', fieldId: 'f_amount', source: 'f_amount + 10' },
        context,
      ).ready,
    ).toBe(true);

    expect(
      ruleBuilderBuild(
        {
          template: 'calculate-total',
          fieldId: 'f_amount',
          tableFieldId: 'f_lines',
          columnFieldId: 'f_qty',
        },
        context,
      ).ready,
    ).toBe(true);
  });
});
