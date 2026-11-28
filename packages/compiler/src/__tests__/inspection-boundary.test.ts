import { describe, expect, it } from 'vitest';
import { compileInspected, inspectSchemaDocument } from '@azx-pbc/axiom-compiler';
import type { Inspection } from '@azx-pbc/axiom-compiler';
import { isRecord } from '@azx-pbc/axiom-runtime';

/** One valid document whose declaration list can be duplicated after the first stage. */
function source(): string {
  return JSON.stringify({
    schemaId: 'inspection_boundary',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_measure',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'field.f_measure',
      },
    ],
    layout: [],
    messages: { 'field.f_measure': { en: 'Measure' } },
    rules: [],
  });
}

describe('the accepted-inspection boundary', () => {
  it('refuses an accepted arm the inspector did not produce', () => {
    // A JavaScript caller can assemble the currently structural accepted arm. It must not turn
    // an unvalidated tree into a compile the closed metaschema and declaration checks skipped.
    const document = JSON.parse(source()) as unknown;
    if (!isRecord(document) || !Array.isArray(document['fields'])) {
      throw new Error('the fixture has no declaration list');
    }
    document['fields'].push(document['fields'][0]);
    const accepted = inspectSchemaDocument(source());
    if (!accepted.ok) throw new Error('the fixture did not pass inspection');
    // Object spread copies the accepted arm's symbol marker too. Provenance must be the exact
    // value the compiler minted, not a marker an open-box caller can copy onto another tree.
    const forged: Inspection = { ...accepted, document };

    expect(() => compileInspected(forged)).toThrow();
  });

  it('does not compile a declaration tree mutated after its inspection', () => {
    const inspection = inspectSchemaDocument(source());
    if (!inspection.ok || !isRecord(inspection.document)) {
      throw new Error('the fixture did not pass inspection');
    }
    const fields = inspection.document['fields'];
    if (!Array.isArray(fields) || fields[0] === undefined) {
      throw new Error('the fixture has no declaration to duplicate');
    }

    // The accepted tree is the compiler's validated value, not a mutable staging buffer. If a
    // caller can append a duplicate here, continuation skips DUPLICATE_IDENTIFIER and emits an
    // artifact whose declaration index silently keeps only one of the two declarations.
    expect(() => {
      fields.push(fields[0]);
      compileInspected(inspection);
    }).toThrow();
  });
});
