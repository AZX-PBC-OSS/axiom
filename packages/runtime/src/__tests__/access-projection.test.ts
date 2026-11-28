import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * `ACCESS-5.1.1`: the report states the effective access of every field the evaluation
 * considered, and `ACCESS-6.1.4` has the host re-check what it displays against that
 * projection. A member refused inside a container read is considered — the evaluation
 * named it in a diagnostic — so it must have an entry, or the host has nothing to check the
 * refused value against.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'access_projection',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rec',
      primitive: 'record',
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'f_copy',
      primitive: 'record',
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_copy',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_copy',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_rec' },
    },
  ],
};

describe('the report access projection', () => {
  it('states a member the container read refused', () => {
    const report = evaluate(
      SCHEMA,
      {
        values: { f_rec: { f_name: 'visible', f_secret: 'withheld' } },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      },
      {},
    );
    expect(report.access).toContainEqual({ fieldId: 'f_secret', access: 'masked' });
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_secret' }),
    );
    // The refused value never reaches the report, even through the diagnostic that names it.
    expect(JSON.stringify(report)).not.toContain('withheld');
  });
});
