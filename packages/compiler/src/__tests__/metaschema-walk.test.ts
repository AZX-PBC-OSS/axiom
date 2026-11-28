import { describe, expect, it } from 'vitest';
import { isRecord } from '@azx-pbc/axiom-runtime';
import { compile, compileInspected } from '../compile.js';
import { validateCompiledArtifact } from '../compile/artifact-members.js';
import { closedShapeErrors } from '../schema/closed.js';
import { metaschemaValidations } from '../schema/measurement.js';
import { inspectSchemaDocument } from '../schema/validate.js';

/**
 * One authored document is walked by the closed metaschema once, and the artifact the compile
 * emits is walked once by its own gate.
 *
 * `metaschemaValidations` counts validations rather than time, so these are the assertions a
 * stopwatch cannot make: a second walk of the authored document is a number, not a slower run.
 * The candidate gate's staging (`schema/closed.ts`) reads a document tree that has no source
 * text, and the compile continues from the inspection its own first stage produced, so the two
 * doors below share the one walk rather than repeating it.
 *
 * The count and the walk are read from source here because the counter lives beside the walk:
 * the public entry points of the built package are the same functions, one module graph away.
 */

const source = JSON.stringify({
  schemaId: 'walk_budget',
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

/** The valid document the counts below are measured on. */
function documentOf(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(source);
  if (!isRecord(parsed)) throw new Error('the fixture is not an object');
  return parsed;
}

describe('the metaschema walk budget', () => {
  it('walks an authored document once per inspection', () => {
    const before = metaschemaValidations();
    const inspection = inspectSchemaDocument(source);
    expect(inspection.ok).toBe(true);
    expect(metaschemaValidations() - before).toBe(1);
  });

  it('walks a document tree once through the standalone closed-shape door', () => {
    // The gate that reads a host-loaded draft has no source text, so it reads this entry; it is
    // the same walk and the same rendering, not a second implementation of either.
    const before = metaschemaValidations();
    expect(closedShapeErrors(documentOf())).toEqual([]);
    expect(metaschemaValidations() - before).toBe(1);
  });

  it('is the one rendering the inspection carries', () => {
    // `Inspection.closedShape` is the standalone door's own answer, so a caller selecting the
    // closed-shape stage before the layout walk and a caller reading the compile's report never
    // disagree about the reason or its location.
    const invalid = { ...documentOf(), field: [] };
    const walk = closedShapeErrors(invalid);
    const inspection = inspectSchemaDocument(JSON.stringify(invalid));
    expect(inspection.ok).toBe(false);
    if (inspection.ok) return;
    expect(inspection.closedShape).toEqual(walk);
  });

  it('costs one authored walk and one emitted-artifact walk per compile', () => {
    const before = metaschemaValidations();
    const result = compile(source);
    expect(result.ok).toBe(true);
    expect(metaschemaValidations() - before).toBe(2);
  });

  it('continues from an accepted inspection without walking the authored document again', () => {
    const inspection = inspectSchemaDocument(source);
    if (!inspection.ok) throw new Error('the fixture did not pass inspection');

    const before = metaschemaValidations();
    const result = compileInspected(inspection);
    expect(result.ok).toBe(true);
    // The inspection is the compile's own first stage; only the emission gate walks.
    expect(metaschemaValidations() - before).toBe(1);
  });

  it('stops after the authored walk when the closed shape refuses the document', () => {
    const invalid = JSON.stringify({ ...documentOf(), field: [] });
    const before = metaschemaValidations();
    const result = compile(invalid);
    expect(result.ok).toBe(false);
    // Nothing was composed, so the emission gate has nothing to admit.
    expect(metaschemaValidations() - before).toBe(1);
  });

  it('walks the composed artifact once through the emission gate', () => {
    const result = compile(source);
    if (!result.ok) throw new Error('the fixture did not compile');
    // The server artifact elides the default tier, and the gate states the artifact-only member
    // as present: the same composed tree `compile()` validates before it narrows.
    const composed: Record<string, unknown> = { ...result.schema, target: 'server' };
    const before = metaschemaValidations();
    expect(validateCompiledArtifact(composed)).toEqual([]);
    expect(metaschemaValidations() - before).toBe(1);
  });
});
