import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringStore, PreviewOptions } from '@azx-pbc/axiom-builder';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { heldPreviewArtifact, holdPreviewArtifact } from '../../dist/preview/held.js';
import { previewCompiles } from '../../dist/preview/measurement.js';
import { candidateCompiles } from '../../dist/store/measurement.js';

/**
 * What a preview costs, and when it may skip the compile.
 *
 * The preview compiles the draft's single-locale source. A store dispatch already compiled the
 * same draft to check it, so the preview of the committed state reuses that exact artifact rather
 * than paying for the compile twice per keystroke. The counts below are the property: one preview
 * compiles at most once, and none at all when the held artifact is the one it would produce.
 */

/** A one-locale draft: its strict compile *is* its single-locale preview source. */
function singleLocaleDocument(): AuthoringDocument {
  const document = createEmptySchema({ schemaId: 'preview_reuse', defaultLocale: 'en' });
  const store = createAuthoringStore(document);
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_measure',
      severity: 'block',
      expression: { mode: 'advanced', source: 'f_measure > 0' },
      message: 'The amount must be positive',
    },
  });
  return store.getState().document;
}

/** A draft with a second locale declared and its text outstanding. */
function gappedTwoLocaleDocument(): AuthoringDocument {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'preview_gaps', defaultLocale: 'en', locales: ['en', 'pt'] }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  return store.getState().document;
}

describe('a preview compiles its draft at most once', () => {
  it('compiles the source once for a preview built from scratch', () => {
    const before = previewCompiles();
    // A copy is a draft no dispatch compiled, which is what "from scratch" states; the store's
    // own state carries the artifact its gate compiled.
    const preview = compilePreview({ ...singleLocaleDocument() });

    expect(preview.ok).toBe(true);
    expect(previewCompiles() - before).toBe(1);
  });

  it('compiles the fallback of a draft that no strict compile admits', () => {
    const document = gappedTwoLocaleDocument();
    expect(compile(serializeDocument(document)).ok).toBe(false);

    const before = previewCompiles();
    const preview = compilePreview(document, { locale: 'pt' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(previewCompiles() - before).toBe(1);
    expect(preview.translationGaps.length).toBeGreaterThan(0);
  });

  it('reuses a held artifact only for the document object and exact source it was filed for', () => {
    // The hold is a module-level slot, so the pairing it trusts is the whole guard. A host cannot
    // reach `holdPreviewArtifact` (the package exports no such entry), and this case proves what
    // happens if in-package code ever hands it a mismatched pair: the preview compiles.
    const store = storeWithMeasure();
    const document = store.getState().document;
    const filed = heldPreviewArtifact(document);
    if (filed === undefined) throw new Error('the dispatch filed no artifact');
    const foreign = compile(serializeDocument({ ...document, schemaVersion: 9 }));
    if (!foreign.ok) throw new Error('the foreign draft did not compile');

    try {
      // The same text, a different document object: not the state the gate compiled.
      const copy = { ...document };
      holdPreviewArtifact(copy, { source: filed.source, schema: foreign.schema });
      let before = previewCompiles();
      let preview = compilePreview(document);
      if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'refused');
      expect(previewCompiles() - before).toBe(1);

      // The same object, an artifact filed under other source text: not this draft either.
      holdPreviewArtifact(document, { source: '{"not":"the document"}', schema: foreign.schema });
      before = previewCompiles();
      preview = compilePreview(document);
      if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'refused');
      expect(previewCompiles() - before).toBe(1);

      // The exact pairing a committed dispatch files is the only one reused.
      holdPreviewArtifact(document, filed);
      before = previewCompiles();
      preview = compilePreview(document);
      if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'refused');
      expect(previewCompiles() - before).toBe(0);
    } finally {
      holdPreviewArtifact(document, filed);
    }
  });

  it('cannot be handed an artifact from another edition', () => {
    // A `sourceHash` and a locale are assertions *beside* a schema, not facts derived from it, so a
    // caller could pair this draft's assertions with an artifact compiled from a different edition
    // and render a form the draft no longer is. Nothing cheaper than the compile proves which draft
    // an artifact belongs to, so the input does not exist: the extra member is a type error and the
    // runtime ignores it and compiles the draft.
    const document = singleLocaleDocument();
    const foreign = singleLocaleDocument();
    const other = compile(
      serializeDocument({
        ...foreign,
        schemaVersion: 99,
        rules: (foreign.rules ?? []).map((rule) => ({ ...rule, expr: 'f_measure > 100' })),
      }),
    );
    if (!other.ok) throw new Error('the foreign draft did not compile');

    const before = previewCompiles();
    // Deliberately invalid TypeScript input: a JavaScript caller can still state the removed
    // member, and the runtime must ignore it rather than evaluate the foreign schema.
    const options = {
      input: { values: { f_measure: '2' } },
      artifact: { sourceHash: 'anything', locale: 'en', schema: other.schema },
    } as unknown as PreviewOptions;
    const preview = compilePreview(document, options);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(previewCompiles() - before).toBe(1);
    // The draft was compiled here, so the state is the draft's, not the foreign artifact's.
    const fresh = compilePreview({ ...document }, { input: { values: { f_measure: '2' } } });
    if (!fresh.ok) throw new Error('the same draft did not preview');
    expect(canonicalizeRestricted(preview.state)).toBe(canonicalizeRestricted(fresh.state));
  });
});

/** A store whose draft is complete in its one locale once `addField` has committed. */
function storeWithMeasure(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'preview_hold', defaultLocale: 'en' }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  return store;
}

/** The one rule `storeWithMeasure`'s draft gains, written as source so no message mints a gap. */
const POSITIVE_RULE = {
  ruleId: 'r_positive',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_measure',
  severity: 'block',
  expression: { mode: 'advanced', source: 'f_measure > 0' },
  message: 'The amount must be positive',
} as const;

/** Commits the rule and returns the state, failing the case if the store refused it. */
function commitPositiveRule(store: AuthoringStore): AuthoringDocument {
  const added = store.dispatch({ kind: 'addRule', rule: POSITIVE_RULE });
  if (!added.ok) throw new Error(added.refusal.detail);
  return added.state.document;
}

describe('a dispatch and the preview of the state it committed', () => {
  it('compiles once, not once per side', () => {
    const store = storeWithMeasure();
    const gateBefore = candidateCompiles();
    const previewBefore = previewCompiles();

    const document = commitPositiveRule(store);
    const preview = compilePreview(document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    // The candidate gate's compile is the artifact the preview evaluates; a second compile here
    // is the keystroke-plus-preview double compile this wiring removes.
    expect(candidateCompiles() - gateBefore).toBe(1);
    expect(previewCompiles() - previewBefore).toBe(0);
    expect(candidateCompiles() - gateBefore + (previewCompiles() - previewBefore)).toBe(1);
  });

  it('holds no artifact for a draft the strict compile refuses', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'preview_hold_gap',
        defaultLocale: 'en',
        locales: ['en', 'pt'],
      }),
    );
    const gateBefore = candidateCompiles();
    const previewBefore = previewCompiles();

    const added = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
    });
    if (!added.ok) throw new Error(added.refusal.detail);
    const preview = compilePreview(added.state.document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    // A gap fails the inspection, so the candidate stops before the compile stage and produces no
    // artifact to hold; the preview builds its single-locale fallback and costs one compile of
    // its own.
    expect(candidateCompiles() - gateBefore).toBe(0);
    expect(previewCompiles() - previewBefore).toBe(1);
    expect(preview.translationGaps.length).toBeGreaterThan(0);
  });

  it('compiles when the committed draft is mutated in place after the gate read it', () => {
    const store = storeWithMeasure();
    const document = commitPositiveRule(store);
    // A host that mutates the immutable document breaks the store's contract, and the held
    // artifact's source is what keeps the stale value from being shown as the draft's form.
    (document as unknown as { schemaVersion: number }).schemaVersion = 2;
    const before = previewCompiles();

    const preview = compilePreview(document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(previewCompiles() - before).toBe(1);
  });

  it('compiles the single-locale copy for a locale the held artifact was not compiled for', () => {
    const store = createAuthoringStore(
      createEmptySchema({
        schemaId: 'preview_hold_locales',
        defaultLocale: 'en',
        locales: ['en', 'pt'],
      }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
    });
    const translated = store.dispatch({
      kind: 'importTranslations',
      translations: [{ messageKey: 'field.f_measure', locale: 'pt', text: 'Medida' }],
    });
    if (!translated.ok) throw new Error(translated.refusal.detail);
    const before = previewCompiles();

    const preview = compilePreview(translated.state.document, { locale: 'pt' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(previewCompiles() - before).toBe(1);
  });
});
