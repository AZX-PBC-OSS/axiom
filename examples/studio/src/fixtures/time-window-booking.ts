import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * A form that books one time window: a title, the slot itself, the number of people it holds and
 * a note. The slot is a `timeslot`, so a host offers the windows it holds rather than a free-text
 * date.
 *
 * The catalogue is written in English only, so the document declares English only: a locale the
 * fixture has not translated is not a locale it claims, and the strict build stays honest.
 */
export const timeWindowBooking: AuthoringDocument = {
  schemaId: 'time_window_booking',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_request_title',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.f_request_title',
    },
    { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot', labelKey: 'field.f_slot' },
    {
      fieldId: 'f_attendees',
      primitive: 'integer',
      control: 'integer',
      labelKey: 'field.f_attendees',
    },
    { fieldId: 'f_notes', primitive: 'string', control: 'textarea', labelKey: 'field.f_notes' },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section.window',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_request_title', colSpan: 2 },
        {
          kind: 'group',
          columns: 2,
          titleKey: 'layout.group.window',
          children: [
            { kind: 'field', fieldId: 'f_slot', colSpan: 1 },
            { kind: 'field', fieldId: 'f_attendees', colSpan: 1 },
          ],
        },
        { kind: 'field', fieldId: 'f_notes', colSpan: 2 },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_slot_present',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_slot',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_slot_present',
      expr: 'present(f_slot)',
    },
  ],
  messages: {
    'field.f_request_title': { en: 'What is this window for?' },
    'field.f_slot': { en: 'Window' },
    'field.f_attendees': { en: 'People attending' },
    'field.f_notes': { en: 'Notes' },
    'layout.section.window': { en: 'Time window' },
    'layout.group.window': { en: 'Window details' },
    'rule.r_slot_present': { en: 'Choose a window.' },
  },
};
