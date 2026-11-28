import { describe, expect, it } from 'vitest';
import {
  checkSchema,
  closedShapeErrors,
  compile,
  inspectSchemaDocument,
} from '@azx-pbc/axiom-compiler';
import { metaschemaValidations } from '@azx-pbc/axiom-compiler/testing';
import {
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import { artifactBehaviourDerivations } from '@azx-pbc/axiom-runtime/testing';
import { checkCandidate } from '../store/candidate.js';
import type { AuthoringDocument } from '../schema/document.js';
import { emptyFourLocale } from './fixtures.js';

/**
 * Why the candidate gate runs the structural passes before the compile, and what one candidate
 * costs.
 *
 * `checkSchema` is `compile()`, and its stages stop at the first that fails: a draft with a
 * missing translation fails the catalogue stage and never reaches the layout walk. The store's
 * drafts carry missing translations almost all the time, so the compile's verdict says nothing
 * about a placement in exactly the state an author types in. These cases pin that fact, so the
 * two structural passes cannot be "optimised" away as duplicate work.
 *
 * The gate also pins the opposite direction: the closed-shape stage is the compile's own first
 * stage rather than a second walk beside it. One candidate validates its authored document once,
 * and the budget below fails as noisily when a second validation is planted.
 */

/** A store whose one field is committed and whose draft states no reason to refuse it. */
function cleanStore() {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'gate_cost', defaultLocale: 'en', locales: ['en'] }),
  );
  const added = store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  if (!added.ok) throw new Error(added.refusal.detail);
  return store;
}

describe('the candidate gate validates the authored document once', () => {
  it('costs one authored validation and one emitted-artifact validation per dispatch', () => {
    const store = cleanStore();
    const source = serializeDocument(store.getState().document);

    const authoredBefore = metaschemaValidations();
    inspectSchemaDocument(source);
    // The gate's first stage on the document it will compile: one validation, not two.
    expect(metaschemaValidations() - authoredBefore).toBe(1);

    const compileBefore = metaschemaValidations();
    compile(source);
    // The same authored validation, plus the emission gate's validation of the compiled artifact.
    expect(metaschemaValidations() - compileBefore).toBe(2);

    const dispatchBefore = metaschemaValidations();
    const behaviourBefore = artifactBehaviourDerivations();
    const edited = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    if (!edited.ok) throw new Error(edited.refusal.detail);
    expect(metaschemaValidations() - dispatchBefore).toBe(2);
    // The dispatch's compile derives the artifact's behaviour identity once: the declared evidence
    // and the hashes it states are one walk, not one per consumer.
    expect(artifactBehaviourDerivations() - behaviourBefore).toBe(1);
  });

  it('fails the budget when the duplicate validation the gate used to run is planted', () => {
    const document = cleanStore().getState().document;
    const before = metaschemaValidations();
    const checked = checkCandidate(document);
    expect(checked.ok).toBe(true);
    const budget = metaschemaValidations() - before;

    // The stage the gate ran beside the compile before the reuse: a second walk of the same
    // authored document, which the count above now refuses.
    closedShapeErrors(document);

    expect(budget).toBe(2);
    expect(metaschemaValidations() - before).toBeGreaterThan(budget);
  });
});

describe('the candidate gate', () => {
  it('refuses a structurally illegal candidate even where the compile stops at a soft gap', () => {
    const store = createAuthoringStore(emptyFourLocale());
    const added = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
    });
    if (!added.ok) throw new Error(added.refusal.detail);

    // The draft is mid-translation, so the compile's own verdict is the gap and nothing else.
    const verdict = checkSchema(serializeDocument(store.getState().document));
    expect(verdict.ok ? [] : verdict.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'MESSAGE_LOCALE',
    ]);

    const outcome = store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'step', stepId: 's_one', titleKey: 'field.f_measure', children: [] },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('INVALID_LAYOUT');
  });

  it('accepts one soft diagnostic and refuses one hard one in the same dispatch', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'gate_form', defaultLocale: 'en', locales: ['en'] }),
    );
    const added = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_a', label: 'A', primitive: 'string', control: 'text' },
    });
    if (!added.ok) throw new Error(added.refusal.detail);

    // An unfinished expression is a draft state, not a refusal.
    const soft = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_a',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_a',
        expression: { mode: 'advanced', source: 'f_a >' },
        message: 'Must be positive',
      },
    });
    expect(soft.ok ? undefined : soft.refusal.detail).toBeUndefined();
    expect(store.getState().diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'EXPR_PARSE_ERROR',
    ]);

    // A member no node declares is a refusal, and the state it would have produced is gone.
    const before = store.getState();
    const hard = store.dispatch({
      kind: 'addLayoutNode',
      node: { kind: 'field', fieldId: 'f_a', nonsense: true },
    });
    expect(hard.ok ? undefined : hard.refusal.code).toBe('UNKNOWN_PROPERTY');
    expect(store.getState()).toBe(before);
  });
});

/** A one-field, one-locale draft with nothing else to say about it. */
function oneFieldDocument(): Record<string, unknown> {
  return {
    schemaId: 'gate_parity',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_measure',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'field.f_measure',
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f_measure' }],
    messages: { 'field.f_measure': { en: 'Measure' } },
    rules: [],
  };
}

/** One defect per stage: what the gate refuses it as, and the location the compile names. */
const STAGE_CASES = [
  {
    label: 'a declaration id stated twice',
    breakage: (document: Record<string, unknown>) => ({
      ...document,
      fields: [
        {
          fieldId: 'f_measure',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.f_measure',
        },
        { fieldId: 'f_measure', primitive: 'string', control: 'text', labelKey: 'field.f_measure' },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_measure' },
        { kind: 'field', fieldId: 'f_measure' },
      ],
    }),
    code: 'DUPLICATE_ID',
    // The layout authority places the second node on the id it restates; the compile's
    // declaration stage names the declaration that restates it.
    gatePath: '$.layout[1]',
    compilePath: '$.fields[1].fieldId',
  },
  {
    label: 'a control the primitive does not pair with',
    breakage: (document: Record<string, unknown>) => ({
      ...document,
      fields: [
        {
          fieldId: 'f_measure',
          primitive: 'decimal',
          control: 'date',
          labelKey: 'field.f_measure',
        },
      ],
    }),
    code: 'INVALID_STRUCTURE',
    gatePath: '$.fields[0].control',
    compilePath: '$.fields[0].control',
  },
  {
    label: 'a step outside a wizard',
    breakage: (document: Record<string, unknown>) => ({
      ...document,
      layout: [{ kind: 'step', stepId: 's_one', titleKey: 'field.f_measure', children: [] }],
    }),
    code: 'INVALID_LAYOUT',
    gatePath: '$.layout[0]',
    compilePath: '$.layout[0]',
  },
] as const;

/**
 * The stage order, read from one fusion of the compile's first stage.
 *
 * Each case states the refusal the gate gives a defective candidate and the location the compile
 * names for the same defect: the gate's stages are the compiler's own predicates, so the fused
 * inspection cannot report a reason the compile would not. A defect two authorities can both
 * place (a declaration id restated by a second layout node) is refused where the earlier stage
 * names it, which is the stage order this gate documents. The layout stage's separate necessity
 * is the case above — a soft gap the compile stops at.
 */
describe('the gate refuses where the compile names the defect', () => {
  it.each(STAGE_CASES)('refuses $label at the compile’s location', (testCase) => {
    const read = readDocument(testCase.breakage(oneFieldDocument()));
    if (!read.ok) throw new Error(read.refusal.detail);
    const document = read.document;
    const checked = checkCandidate(document);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;

    expect(checked.refusal.code).toBe(testCase.code);
    expect(checked.refusal.path).toBe(testCase.gatePath);

    const verdict = checkSchema(serializeDocument(document));
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.diagnostics.map((diagnostic) => diagnostic.path)).toContain(
      testCase.compilePath,
    );
  });

  it('refuses a document the closed metaschema will not admit', () => {
    const document = createEmptySchema({ schemaId: 'gate_empty', defaultLocale: 'en' });

    const verdict = checkSchema(serializeDocument(document));
    expect(verdict.ok ? [] : verdict.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'SCHEMA_INVALID',
    ]);
    const checked = checkCandidate(document);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    // The refusal vocabulary maps a metaschema reason to the authoring code an editor repairs:
    // a missing required member is a structural defect, not a member nothing declares.
    expect(checked.refusal.code).toBe('INVALID_STRUCTURE');
    expect(checked.refusal.path).toBe('$.fields');
  });

  it('keeps the pre-fusion refusal for a curated closed-shape conflict', () => {
    const document: AuthoringDocument = {
      ...createEmptySchema({ schemaId: 'gate_parity_curated', defaultLocale: 'en' }),
      fields: [
        {
          fieldId: 'f_measure',
          primitive: 'string',
          control: 'select',
          options: [{ code: 'a', labelKey: 'option.a' }],
          optionSource: { kind: 'host', sourceId: 's_options' },
        },
      ],
      messages: { 'option.a': { en: 'A' } },
    };
    const previous = closedShapeErrors(document)[0];
    if (previous === undefined) throw new Error('the closed shape accepted the conflict');

    const before = metaschemaValidations();
    const checked = checkCandidate(document);

    // The experiment's admission condition is exact code/path/order parity with the gate it
    // replaces, including where the compiler's curated diagnostic supersedes a generic `not`:
    // the gate states the walk's own reason, carried on the inspection rather than re-derived.
    expect(metaschemaValidations() - before).toBe(1);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.refusal.code).toBe('INVALID_STRUCTURE');
    expect(checked.refusal.path).toBe(previous.path);
    expect(checked.refusal.detail).toBe(previous.detail);
  });

  it('states a closed-shape reason before a layout defect the same document also has', () => {
    // A document cannot be read by the semantic stages when its closed shape is wrong, so the
    // gate states that reason first even though the layout walk would also refuse this one. The
    // stage order is the compiled document's own, read from one fusion of its first stage.
    const base = createEmptySchema({ schemaId: 'gate_order', defaultLocale: 'en' });
    const document = {
      ...base,
      layout: [{ kind: 'step', stepId: 's_one', titleKey: 'field.f_missing', children: [] }],
    };

    const checked = checkCandidate(document);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.refusal.code).toBe('INVALID_STRUCTURE');
    expect(checked.refusal.path).toBe('$.fields');
  });
});
