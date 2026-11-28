import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * A lookup form: the region chooses a rate from a table the host pins.
 *
 * The declaration is small, and its copy is complete in the two locales it declares: English and
 * Spanish, each key written in both. The rate rule is the part that matters — it reads
 * `t_region_rate`, so the document cannot compile unless the host supplies that table, and the
 * refusal names the pin when it does not.
 */
export const lookupRates: AuthoringDocument = {
  schemaId: 'lookup_rates',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_region',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.f_region',
      options: [
        { code: 'metro', labelKey: 'option.f_region.metro' },
        { code: 'regional', labelKey: 'option.f_region.regional' },
        { code: 'remote', labelKey: 'option.f_region.remote' },
      ],
    },
    {
      fieldId: 'f_quantity',
      primitive: 'integer',
      control: 'integer',
      labelKey: 'field.f_quantity',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section.rate',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_region', colSpan: 1 },
        { kind: 'field', fieldId: 'f_quantity', colSpan: 1 },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_quantity',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_quantity',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_quantity',
      expr: 'f_quantity >= 2',
      // The vectors the gate re-executes: one record on each side of the boundary. A fixture
      // that ships a rule without evidence makes every journey begin by inventing a case.
      testCases: [
        { caseId: 'c_quantity_enough', values: { f_quantity: 10 }, expected: 'PASS' },
        { caseId: 'c_quantity_short', values: { f_quantity: 0 }, expected: 'FAIL' },
      ],
    },
    {
      ruleId: 'r_rate_known',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_region',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'rule.r_rate_known',
      expr: 'lookup(t_region_rate, [f_region]).rate >= 0',
      testCases: [
        { caseId: 'c_rate_known', values: { f_region: 'metro' }, expected: 'PASS' },
        { caseId: 'c_rate_unknown', values: { f_region: 'remote' }, expected: 'FAIL' },
      ],
    },
  ],
  datasets: [{ tableId: 't_region_rate', tableVersion: 1 }],
  messages: {
    'field.f_region': { en: 'Region', es: 'Región' },
    'field.f_quantity': { en: 'Quantity', es: 'Cantidad' },
    'option.f_region.metro': { en: 'Metro', es: 'Metropolitana' },
    'option.f_region.regional': { en: 'Regional', es: 'Regional' },
    'option.f_region.remote': { en: 'Remote', es: 'Remota' },
    'layout.section.rate': { en: 'Regional pricing', es: 'Precios regionales' },
    'rule.r_quantity': { en: 'Enter at least two items.', es: 'Ingrese al menos dos artículos.' },
    'rule.r_rate_known': {
      en: 'This region has no published rate.',
      es: 'Esta región no tiene una tarifa publicada.',
    },
  },
};
