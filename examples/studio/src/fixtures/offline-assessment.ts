import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * An assessment a device captures offline: a site code, one reading, photographs and a signature,
 * in three sections so the record is filled in the order the visit happens.
 *
 * Attachments are arrays of `media_ref`, the signature declares its own capture control, and the
 * form requires a site code — the one rule an operator checks before submitting a record no
 * network ever acknowledged.
 */
export const offlineAssessment: AuthoringDocument = {
  schemaId: 'offline_assessment',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_site_code', primitive: 'string', control: 'text', labelKey: 'field.f_site_code' },
    { fieldId: 'f_reading', primitive: 'decimal', control: 'decimal', labelKey: 'field.f_reading' },
    {
      fieldId: 'f_photos',
      primitive: 'array',
      control: 'tags',
      labelKey: 'field.f_photos',
      items: { primitive: 'media_ref' },
      rowKey: { mode: 'assigned' },
    },
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      // The signature attests the assessment it closes: the site, its reading and the
      // photographs captured as evidence.
      covers: ['f_site_code', 'f_reading', 'f_photos'],
      labelKey: 'field.f_signature',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section.arrival',
      columns: 2,
      children: [{ kind: 'field', fieldId: 'f_site_code', colSpan: 2 }],
    },
    {
      kind: 'section',
      titleKey: 'layout.section.measure',
      children: [{ kind: 'field', fieldId: 'f_reading', colSpan: 1 }],
    },
    {
      kind: 'section',
      titleKey: 'layout.section.close',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_photos', colSpan: 2 },
        { kind: 'field', fieldId: 'f_signature', colSpan: 1 },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_site_code_present',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_site_code',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_site_code_present',
      expr: 'present(f_site_code)',
    },
  ],
  messages: {
    'field.f_site_code': { en: 'Site code' },
    'field.f_reading': { en: 'Reading' },
    'field.f_photos': { en: 'Photographs' },
    'field.f_signature': { en: 'Signature' },
    'layout.section.arrival': { en: 'Arrival' },
    'layout.section.measure': { en: 'Measurement' },
    'layout.section.close': { en: 'Evidence and signature' },
    'rule.r_site_code_present': { en: 'Enter the site code before you close the assessment.' },
  },
};
