import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * A request laid out in two-column groups, with a closed category domain, a quantity rule and an
 * approval gate over the requested budget. The gate is a document-level rule the studio previews
 * and the publish gate reports on; a host reads its status from the compiled artifact.
 */
export const multiColumnRequest: AuthoringDocument = {
  schemaId: 'multi_column_request',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_request_title',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.f_request_title',
    },
    {
      fieldId: 'f_category',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.f_category',
      options: [
        { code: 'standard', labelKey: 'option.f_category.standard' },
        { code: 'urgent', labelKey: 'option.f_category.urgent' },
      ],
    },
    {
      fieldId: 'f_quantity',
      primitive: 'integer',
      control: 'integer',
      labelKey: 'field.f_quantity',
    },
    { fieldId: 'f_budget', primitive: 'integer', control: 'integer', labelKey: 'field.f_budget' },
    {
      fieldId: 'f_approval_note',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.f_approval_note',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section.request',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_request_title', colSpan: 2 },
        {
          kind: 'group',
          columns: 2,
          titleKey: 'layout.group.request',
          children: [
            { kind: 'field', fieldId: 'f_category', colSpan: 1 },
            { kind: 'field', fieldId: 'f_quantity', colSpan: 1 },
          ],
        },
        {
          kind: 'group',
          columns: 2,
          titleKey: 'layout.group.approval',
          children: [
            { kind: 'field', fieldId: 'f_budget', colSpan: 1 },
            { kind: 'field', fieldId: 'f_approval_note', colSpan: 1 },
          ],
        },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_quantity_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_quantity',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_quantity_positive',
      expr: 'f_quantity >= 1',
    },
    {
      ruleId: 'r_approval',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'rule.r_approval',
      expr: 'f_budget <= 1000',
      gate: {
        hard: true,
        items: [{ itemId: 'i_budget', expr: 'f_budget <= 1000', messageKey: 'gate.i_budget' }],
      },
    },
  ],
  primaryGateId: 'r_approval',
  messages: {
    'field.f_request_title': { en: 'What is being requested?', es: '¿Qué se solicita?' },
    'field.f_category': { en: 'Category', es: 'Categoría' },
    'field.f_quantity': { en: 'Quantity', es: 'Cantidad' },
    'field.f_budget': { en: 'Requested budget', es: 'Presupuesto solicitado' },
    'field.f_approval_note': { en: 'Approval note', es: 'Nota de aprobación' },
    'option.f_category.standard': { en: 'Standard', es: 'Estándar' },
    'option.f_category.urgent': { en: 'Urgent', es: 'Urgente' },
    'layout.section.request': { en: 'Request', es: 'Solicitud' },
    'layout.group.request': { en: 'What is needed', es: 'Lo que se necesita' },
    'layout.group.approval': { en: 'Budget and approval', es: 'Presupuesto y aprobación' },
    'rule.r_quantity_positive': {
      en: 'The quantity must be at least one.',
      es: 'La cantidad debe ser al menos uno.',
    },
    'rule.r_approval': {
      en: 'This request needs approval before it is sent.',
      es: 'Esta solicitud necesita aprobación antes de enviarse.',
    },
    'gate.i_budget': {
      en: 'The requested budget is above the approval threshold.',
      es: 'El presupuesto solicitado supera el umbral de aprobación.',
    },
  },
};
