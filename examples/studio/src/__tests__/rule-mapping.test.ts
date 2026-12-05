import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { createAuthoringStore } from '@azx-pbc/axiom-builder';
import type { EmittedRule } from '@azx-pbc/axiom-form-builder';
import { RULE_TEMPLATES } from '@azx-pbc/axiom-form-builder';
import type { RuleTemplateId } from '@azx-pbc/axiom-form-builder';
import { describe, expect, it } from 'vitest';
import { commandForEmittedRule, ruleContextOf } from '../studio/rule-context.js';

/**
 * Every rule template's emitted command is one the store accepts.
 *
 * A committed rule names the message slot it expects the host to fill, so the mapping forwards that
 * key to `addRule` and each template here names its own: two rules filing text under one key is a
 * refusal, and that refusal is what a shared key would hide. This case dispatches one rule per
 * template into a real store, so a template whose mapping regresses fails by name.
 */

const document: AuthoringDocument = {
  schemaId: 'rule_mapping_probe',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_amount', primitive: 'integer', control: 'integer', labelKey: 'field.f_amount' },
    { fieldId: 'f_total', primitive: 'integer', control: 'integer', labelKey: 'field.f_total' },
  ],
  layout: [{ kind: 'field', fieldId: 'f_amount' }],
  messages: {
    'field.f_amount': { en: 'Amount' },
    'field.f_total': { en: 'Total' },
  },
};

/** One emitted rule per template, in the shape the template builder hands its host. */
const EMITTED: Readonly<Record<RuleTemplateId, EmittedRule>> = {
  require: {
    kind: 'required',
    scope: 'field',
    fieldId: 'f_amount',
    expr: 'true',
    evaluateOn: 'client',
  },
  'show-hide': {
    kind: 'visible',
    scope: 'record',
    fieldIds: ['f_amount'],
    expr: 'true',
    evaluateOn: 'client',
  },
  'calculate-total': {
    kind: 'compute',
    scope: 'record',
    fieldId: 'f_total',
    expr: '1',
    evaluateOn: 'client',
  },
  'calculate-count': {
    kind: 'compute',
    scope: 'record',
    fieldId: 'f_total',
    expr: '1',
    evaluateOn: 'client',
  },
  'calculate-any': {
    kind: 'compute',
    scope: 'record',
    fieldId: 'f_total',
    expr: '1',
    evaluateOn: 'client',
  },
  'calculate-all': {
    kind: 'compute',
    scope: 'record',
    fieldId: 'f_total',
    expr: '1',
    evaluateOn: 'client',
  },
  'calculate-formula': {
    kind: 'compute',
    scope: 'record',
    fieldId: 'f_total',
    expr: '1',
    evaluateOn: 'client',
  },
  check: {
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    expr: 'f_amount >= 1',
    evaluateOn: 'client',
  },
  'no-duplicate': { kind: 'validate', scope: 'record', expr: 'true', evaluateOn: 'client' },
  'block-submission': {
    kind: 'gate',
    scope: 'record',
    expr: 'true',
    evaluateOn: 'client',
    gate: { hard: true, items: [{ itemId: 'i_gate', expr: 'true', messageKey: 'gate.i_gate' }] },
  },
  'choose-from-table': {
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    expr: 'f_amount >= 1',
    evaluateOn: 'client',
  },
};

describe('the emitted-rule mapping', () => {
  it('dispatches every template into a real store', () => {
    const store = createAuthoringStore(document);
    for (const template of RULE_TEMPLATES) {
      const ruleId = `r_${template.id.replaceAll('-', '_')}`;
      const rule = {
        ...EMITTED[template.id],
        ruleId,
        messageKey: `rule.${ruleId}`,
      };
      const outcome = store.dispatch(commandForEmittedRule(rule, `The ${template.id} check.`));
      expect(outcome, template.id).toMatchObject({ ok: true });
    }
  });
});

const GROUPED_DOCUMENT: AuthoringDocument = {
  schemaId: 'rule_context_grouped',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.f_name' },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      labelKey: 'field.f_lines',
      rowKey: { mode: 'assigned' },
      fields: [
        {
          fieldId: 'f_amount',
          primitive: 'integer',
          control: 'integer',
          labelKey: 'field.f_amount',
        },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      sectionId: 's_main',
      titleKey: 'section.main',
      children: [
        {
          kind: 'group',
          columns: 2,
          children: [{ kind: 'field', fieldId: 'f_name' }],
        },
        { kind: 'field', fieldId: 'f_lines' },
      ],
    },
  ],
  messages: {
    'field.f_name': { en: 'Name' },
    'field.f_lines': { en: 'Lines' },
    'field.f_amount': { en: 'Amount' },
    'section.main': { en: 'Main' },
  },
};

describe('the rule context sections', () => {
  it('names questions inside groups and table members as the section fields', () => {
    const context = ruleContextOf(GROUPED_DOCUMENT, 'en');
    const section = (context.sections ?? []).find((entry) => entry.sectionId === 's_main');
    expect(section, 'the section is a rule target').not.toBeUndefined();
    // A page whose questions sit inside a group is not an empty page: the walk is generic over
    // every container kind, so grouped questions are the fields the section holds.
    expect(section?.fieldIds).toContain('f_name');
    expect(section?.fieldIds).toContain('f_lines');
    // A table's members are exposed as that field's columns for row scope: the layout places
    // the table, never its members, so the section names the table and the context carries
    // the members beside it.
    const table = context.fields.find((entry) => entry.fieldId === 'f_lines');
    expect(table?.columns?.map((column) => column.fieldId)).toContain('f_amount');
  });
});
