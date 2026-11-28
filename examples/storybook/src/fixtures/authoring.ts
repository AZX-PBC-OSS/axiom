import { createEmptySchema } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { RuleContext } from '@azx-pbc/axiom-form-builder';

/**
 * One authored document, and the descriptors the authoring surfaces read.
 *
 * The document is the builder's own type, started by the builder's constructor and filled with
 * the same declarations the Studio edits. The `RuleContext` is host code: the package's
 * controlled editors take descriptors rather than reaching for a store, so the story does what
 * an adopting admin does and maps the document into them.
 */

const EMPTY = createEmptySchema({ schemaId: 'story_authoring', defaultLocale: 'en' });

export const AUTHORING_DOCUMENT: AuthoringDocument = {
  ...EMPTY,
  titleKey: 'form.title',
  fields: [
    {
      fieldId: 'f_full_name',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.full_name',
    },
    {
      fieldId: 'f_email',
      primitive: 'string',
      control: 'email',
      labelKey: 'field.email',
    },
    {
      fieldId: 'f_total_area',
      primitive: 'decimal',
      control: 'decimal',
      labelKey: 'field.total_area',
      scale: 2,
    },
    {
      fieldId: 'f_notes',
      primitive: 'string',
      control: 'textarea',
      labelKey: 'field.notes',
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      labelKey: 'field.rows',
      rowKey: { mode: 'assigned' },
      fields: [
        {
          fieldId: 'f_amount',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.amount',
          scale: 2,
        },
        {
          fieldId: 'f_approved',
          primitive: 'boolean',
          control: 'checkbox',
          labelKey: 'field.approved',
        },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      sectionId: 'section_details',
      titleKey: 'layout.details',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_full_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_email', colSpan: 1 },
        { kind: 'field', fieldId: 'f_total_area', colSpan: 1 },
        { kind: 'field', fieldId: 'f_notes', colSpan: 2 },
        { kind: 'field', fieldId: 'f_rows', colSpan: 2 },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_required_name',
      kind: 'required',
      scope: 'field',
      evaluateOn: 'client',
      expr: 'true',
      fieldId: 'f_full_name',
      severity: 'block',
      messageKey: 'msg.required_name',
    },
    {
      ruleId: 'r_total_area_positive',
      kind: 'validate',
      scope: 'field',
      evaluateOn: 'client',
      expr: 'f_total_area > 0',
      fieldId: 'f_total_area',
      severity: 'block',
      messageKey: 'msg.total_area_positive',
    },
    {
      ruleId: 'r_email_shape',
      kind: 'validate',
      scope: 'field',
      evaluateOn: 'client',
      expr: 'is_email(f_email)',
      fieldId: 'f_email',
      severity: 'warn',
      messageKey: 'msg.email_shape',
    },
  ],
  messages: {
    'form.title': { en: 'Site survey' },
    'layout.details': { en: 'Survey details' },
    'field.full_name': { en: 'Full name' },
    'field.email': { en: 'Email address' },
    'field.total_area': { en: 'Total area (m²)' },
    'field.notes': { en: 'Notes' },
    'field.rows': { en: 'Line items' },
    'field.amount': { en: 'Amount' },
    'field.approved': { en: 'Approved' },
    'msg.required_name': { en: 'Enter the surveyor’s full name.' },
    'msg.total_area_positive': { en: 'Enter an area greater than zero.' },
    'msg.email_shape': { en: 'This does not look like an email address.' },
  },
};

/** The descriptors the controlled authoring surfaces read, in the document's own order. */
export const AUTHORING_CONTEXT: RuleContext = {
  fields: [
    {
      fieldId: 'f_full_name',
      label: 'Full name',
      primitive: 'string',
    },
    {
      fieldId: 'f_email',
      label: 'Email address',
      primitive: 'string',
    },
    {
      fieldId: 'f_total_area',
      label: 'Total area (m²)',
      primitive: 'decimal',
      scale: 2,
    },
    {
      fieldId: 'f_notes',
      label: 'Notes',
      primitive: 'string',
    },
    {
      fieldId: 'f_rows',
      label: 'Line items',
      primitive: 'array',
      itemPrimitive: 'string',
      columns: [
        { fieldId: 'f_amount', label: 'Amount', primitive: 'decimal', scale: 2 },
        { fieldId: 'f_approved', label: 'Approved', primitive: 'boolean' },
      ],
    },
  ],
  sections: [
    {
      sectionId: 'section_details',
      label: 'Survey details',
      fieldIds: ['f_full_name', 'f_email', 'f_total_area', 'f_notes', 'f_rows'],
    },
  ],
};

/** The message text the rule list resolves keys through, as a host's catalogue supplies it. */
export const AUTHORING_MESSAGES: Readonly<Record<string, string>> = {
  'msg.required_name': 'Enter the surveyor’s full name.',
  'msg.total_area_positive': 'Enter an area greater than zero.',
  'msg.email_shape': 'This does not look like an email address.',
};

/** The editor catalogue a rule's message panel writes back into. */
export const AUTHORING_CATALOGUE = {
  locales: ['en', 'es'],
  defaultLocale: 'en',
  messages: {
    'msg.required_name': {
      en: 'Enter the surveyor’s full name.',
      es: 'Introduzca el nombre completo del inspector.',
    },
    'msg.total_area_positive': {
      en: 'Enter an area greater than zero.',
      es: 'Introduzca un área mayor que cero.',
    },
  },
} as const;
