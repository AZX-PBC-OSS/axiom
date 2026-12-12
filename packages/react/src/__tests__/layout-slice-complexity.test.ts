import { createEngine, evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type { EvaluationInput, FormState, LayoutNodeView } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { fieldFacts } from '../store/fields.js';
import { fieldsByIdOf } from '../store/form-state-index.js';
import { layoutSliceOf } from '../store/layout.js';
import { compiledPresentation } from '../session-source.js';
import { SCALE_ACCESS, SCALE_SCHEMA, SCALE_VALUES, SCALAR_COUNT } from './render-scale-fixture.js';

/**
 * The layout slice's cost is one pass over the declared fields, not one scan per placed field.
 *
 * A section that places five hundred fields is the shape a host renders from its layout. The
 * slice behind that section's badge runs on every publish, so a `find` over `form.fields` for
 * each leaf is a quadratic read per keystroke — measured at twelve times the keystroke cost of
 * the same form without the section. This pins the algorithmic property with counts, because a
 * wall-clock ceiling would only say the machine was slow.
 *
 * The counter is a `Proxy` over the declaration array. Reading one index per declaration is the
 * budget; scanning the array once per leaf is not.
 */

const INPUT: EvaluationInput = { values: SCALE_VALUES, access: SCALE_ACCESS };
/** The presentation and declaration index the slices under test read. */
const SOURCE = compiledPresentation(SCALE_SCHEMA);
const FACTS = fieldFacts(SCALE_SCHEMA.fields);

function open(): {
  readonly engine: ReturnType<typeof createEngine>;
  readonly views: readonly LayoutNodeView[];
} {
  return {
    engine: createEngine(SCALE_SCHEMA, { input: INPUT }),
    views: evaluatePresentation(SCALE_SCHEMA, INPUT),
  };
}

/** The form state with a declared-field array that counts the index reads it serves. */
function counting(form: FormState): { readonly form: FormState; readonly reads: () => number } {
  let reads = 0;
  const fields = new Proxy(form.fields, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  return { form: { ...form, fields }, reads: () => reads };
}

function sectionNamed(views: readonly LayoutNodeView[], sectionId: string): LayoutNodeView {
  const found = views.find((view) => view.kind === 'section' && view.sectionId === sectionId);
  if (found === undefined) throw new Error(`the fixture declares no section ${sectionId}`);
  return found;
}

describe('a layout section placing every field', () => {
  it('reads each declared field once, not once per placed leaf', () => {
    const { engine, views } = open();
    const section = sectionNamed(views, 'sec_fields');
    const counted = counting(engine.getFormState());

    const slice = layoutSliceOf(section, SOURCE, engine, counted.form, FACTS);

    expect(slice.visible).toBe(true);
    expect(slice.errorCount).toBe(0);
    // The declaration list holds the scalars and the two array containers. One indexed pass is
    // about `SCALAR_COUNT`; a per-leaf scan was roughly `SCALAR_COUNT² / 2` (about 126,000).
    expect(
      counted.reads(),
      `the slice read ${String(counted.reads())} declaration entries for ${String(SCALAR_COUNT)} placed fields; ` +
        'one indexed pass is the budget, a scan per leaf is the regression',
    ).toBeLessThanOrEqual(SCALAR_COUNT * 2);
  });

  it('reads no declaration entry when the caller shares the index', () => {
    const { engine, views } = open();
    const section = sectionNamed(views, 'sec_fields');
    const form = engine.getFormState();
    const counted = counting(form);

    layoutSliceOf(section, SOURCE, engine, counted.form, FACTS, fieldsByIdOf(form));

    expect(counted.reads(), 'a shared declaration index read the array again').toBe(0);
  });

  it('indexes the declarations it was handed, so a stale index cannot answer', () => {
    const { engine } = open();
    const form = engine.getFormState();

    // The prebuilt index is the answer the store shares; a slice that ignored it would still
    // read the declaring array, which the previous case counts. This one pins the identity:
    // the index maps every declared field to the entry the slice would have found.
    const byId = fieldsByIdOf(form);
    expect(byId.size).toBe(form.fields.length);
    expect(byId.get('f_010')).toBe(form.fields.find((field) => field.fieldId === 'f_010'));
  });
});
