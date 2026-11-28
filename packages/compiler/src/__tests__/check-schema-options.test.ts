import { describe, expect, it } from 'vitest';
import { checkSchema, compileDataset } from '@azx-pbc/axiom-compiler';

/** A pinned table a preview must be given, or the document's own declaration cannot be checked. */
const tableSource = JSON.stringify({
  tableId: 't_region',
  tableVersion: 1,
  binding: 'data',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'band', primitive: 'string', role: 'output' },
  ],
  rows: [{ rowId: 'row_north', key: ['north'], output: { band: 'coastal' } }],
});

/** A document that names the table and pins its version. */
const documentSource = JSON.stringify({
  schemaId: 's_check',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_region',
      primitive: 'string',
      control: 'select',
      labelKey: 'f.region',
      options: [{ code: 'north', labelKey: 'o.north' }],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_region', colSpan: 1 }],
    },
  ],
  datasets: [{ tableId: 't_region', tableVersion: 1 }],
  rules: [
    {
      ruleId: 'r_band',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_region',
      severity: 'block',
      evaluateOn: 'client',
      expr: 'lookup(t_region, [f_region], context.record_date).band == "coastal"',
      messageKey: 'v.band',
    },
  ],
  messages: {
    'f.region': { en: 'Region.' },
    'layout.section': { en: 'Section.' },
    'o.north': { en: 'North.' },
    'v.band': { en: 'The band does not match.' },
  },
});

describe('checkSchema forwards its compile options', () => {
  it('refuses a document whose pinned table it was not given', () => {
    const verdict = checkSchema(documentSource);
    expect(verdict.ok).toBe(false);
    expect(verdict.ok ? [] : verdict.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'DATASET_DECLARATION_MISSING',
    );
  });

  it('accepts that document once the compiled table is supplied', () => {
    const compiled = compileDataset({ format: 'json', text: tableSource });
    if (!compiled.ok) throw new Error('the fixture table did not compile');
    const verdict = checkSchema(documentSource, { datasets: [compiled.dataset.declaration] });
    expect(verdict).toEqual({ ok: true, schemaId: 's_check', schemaVersion: 1 });
  });
});
