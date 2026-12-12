import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  buildDocument,
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  reviewDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringStore,
  BuildDocumentOptions,
  PreviewOptions,
} from '@azx-pbc/axiom-builder';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { artifactBehaviourDerivations } from '@azx-pbc/axiom-runtime/testing';
import { heldPreviewArtifact, holdPreviewArtifact } from '../../dist/preview/held.js';
import { previewCompiles } from '../../dist/preview/measurement.js';
import { candidateCompiles } from '../../dist/store/measurement.js';

/**
 * What a preview costs, and when it may skip the compile.
 *
 * The preview compiles the draft's single-locale source. A store dispatch already compiled the
 * same draft to check it, and the store's opening diagnostics and a default build compile that
 * same source too, so each of those reads the artifact the one-slot hold carries rather than
 * paying for the compile again. The counts below are the property: one preview compiles at most
 * once, none at all when the held artifact is the one it would produce, and a build whose options
 * or table declarations state another artifact neither reads the hold nor fills it.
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

  it('does not reuse a dataset-free held artifact for a preview that supplies a table', () => {
    const document = pinnedDraft();
    const built = buildDocument(document);
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    expect(heldPreviewArtifact(document)).toBeDefined();
    const before = previewCompiles();

    const withoutTables = compilePreview(document);
    if (!withoutTables.ok)
      throw new Error(withoutTables.diagnostics[0]?.detail ?? 'the preview was refused');
    expect(previewCompiles() - before).toBe(0);

    // The held artifact was compiled without the declarations this caller states, so it proves
    // nothing about the compile that reads them: the preview compiles its own.
    const withTable = compilePreview(document, { datasets: [codesDeclaration()] });
    if (!withTable.ok)
      throw new Error(withTable.diagnostics[0]?.detail ?? 'the preview was refused');
    expect(previewCompiles() - before).toBe(1);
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

/** A valid one-locale draft, written directly so no dispatch and no build has filed its artifact. */
function validDraft(): AuthoringDocument {
  return {
    schemaId: 'preview_open',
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
    layout: [{ kind: 'field', fieldId: 'f_measure' }],
    messages: { 'field.f_measure': { en: 'Measure' } },
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/**
 * A draft that pins a table nothing in it reads, so a dataset-free compile admits it.
 *
 * That is the state a host still holding a declaration for the pinned table can then ask a preview
 * or a build about, and the state the reuse guards have to answer for: the compile they would run
 * reads a table the held artifact was produced without.
 */
function pinnedDraft(): AuthoringDocument {
  return { ...validDraft(), datasets: [{ tableId: 't_codes', tableVersion: 1 }] };
}

/** The declaration a host supplies for the table `pinnedDraft` pins. */
function codesDeclaration(): CompiledDatasetDeclaration {
  const compiled = compileDataset({
    format: 'json',
    text: JSON.stringify({
      tableId: 't_codes',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['A', 'B'],
    }),
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.dataset.declaration;
}

describe('the opening compile, the preview and the build of one draft', () => {
  it('compiles a valid open once and nothing for the preview or the build of it', () => {
    const document = validDraft();
    const before = artifactBehaviourDerivations();

    const store = createAuthoringStore(document);
    expect(store.getState().diagnostics).toEqual([]);
    // The opening compile wants the whole verdict, so it is the one compile this state costs.
    expect(artifactBehaviourDerivations() - before).toBe(1);

    const previewBefore = previewCompiles();
    const preview = compilePreview(store.getState().document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
    expect(previewCompiles() - previewBefore).toBe(0);

    const built = buildDocument(store.getState().document);
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    expect(built.schema.schemaId).toBe('preview_open');
    // One strict compile for the whole open, preview and build of an unchanged draft.
    expect(artifactBehaviourDerivations() - before).toBe(1);
  });

  it('opens a store on the verdict a default build already compiled for the draft', () => {
    const document = validDraft();
    const built = buildDocument(document);
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');

    const before = artifactBehaviourDerivations();
    const store = createAuthoringStore(document);

    expect(store.getState().diagnostics).toEqual([]);
    expect(artifactBehaviourDerivations() - before).toBe(0);
  });

  it('leaves the held artifact answering for its own draft when the opened draft is refused', () => {
    const accepted = validDraft();
    createAuthoringStore(accepted);
    const filed = heldPreviewArtifact(accepted);
    if (filed === undefined) throw new Error('the valid open filed no artifact');

    // The same draft with a second declared locale and no text for it: the compile refuses it, so
    // there is no artifact to file and the hold must keep answering for the draft it was filed for.
    const gapped: AuthoringDocument = { ...accepted, locales: ['en', 'pt'] };
    const refused = compile(serializeDocument(gapped));
    if (refused.ok) throw new Error('the gapped draft unexpectedly compiled');
    const opened = createAuthoringStore(gapped);

    expect(opened.getState().diagnostics).toEqual(refused.diagnostics);
    expect(heldPreviewArtifact(gapped)).toBeUndefined();
    expect(heldPreviewArtifact(accepted)).toBe(filed);
  });
});

describe('a build and the artifact a dispatch already compiled', () => {
  it('returns the verdict the dispatched state compiled, without compiling it again', () => {
    const store = storeWithMeasure();
    const document = commitPositiveRule(store);
    const held = heldPreviewArtifact(document);
    if (held?.result === undefined) throw new Error('the dispatch filed no compiled verdict');
    const before = artifactBehaviourDerivations();

    const built = buildDocument(document);

    expect(built).toBe(held.result);
    expect(artifactBehaviourDerivations() - before).toBe(0);
  });

  it('compiles an equal document copy rather than borrowing the original object’s verdict', () => {
    const document = validDraft();
    const original = buildDocument(document);
    if (!original.ok) throw new Error(original.diagnostics[0]?.detail ?? 'the build was refused');
    const copy = { ...document };
    const before = artifactBehaviourDerivations();

    const copied = buildDocument(copy);

    if (!copied.ok) throw new Error(copied.diagnostics[0]?.detail ?? 'the build was refused');
    expect(copied).not.toBe(original);
    expect(artifactBehaviourDerivations() - before).toBe(1);
    expect(heldPreviewArtifact(document)).toBeUndefined();
    expect(heldPreviewArtifact(copy)?.result).toBe(copied);
  });

  it('compiles an in-place edited draft rather than returning its stale verdict', () => {
    const store = storeWithMeasure();
    const document = commitPositiveRule(store);
    const held = heldPreviewArtifact(document);
    if (held?.result === undefined) throw new Error('the dispatch filed no compiled verdict');
    (document as unknown as { schemaVersion: number }).schemaVersion = 2;
    const before = artifactBehaviourDerivations();

    const built = buildDocument(document);

    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    expect(built).not.toBe(held.result);
    expect(built.schema.schemaVersion).toBe(2);
    expect(artifactBehaviourDerivations() - before).toBe(1);
    expect(heldPreviewArtifact(document)?.result).toBe(built);
  });

  const NON_DEFAULT_BUILDS: readonly {
    readonly label: string;
    readonly options: BuildDocumentOptions;
  }[] = [
    { label: 'a client artifact', options: { target: 'client' } },
    { label: 'another producer', options: { producerVersion: '0.0.1' } },
    { label: 'no producer stamp', options: { producerVersion: null } },
  ];

  it.each(NON_DEFAULT_BUILDS)('compiles for $label rather than reading the hold', ({ options }) => {
    const store = storeWithMeasure();
    const document = commitPositiveRule(store);
    const held = heldPreviewArtifact(document);
    if (held?.result === undefined) throw new Error('the dispatch filed no compiled verdict');
    const before = artifactBehaviourDerivations();

    const built = buildDocument(document, options);

    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    expect(built).not.toBe(held.result);
    expect(built.schema.target ?? 'server').toBe(options.target ?? 'server');
    if (options.producerVersion === null) {
      expect(Object.hasOwn(built.schema, 'producerVersion')).toBe(false);
    } else if (options.producerVersion !== undefined) {
      expect(built.schema['producerVersion']).toBe(options.producerVersion);
    }
    expect(artifactBehaviourDerivations() - before).toBe(1);
    // A build that is not the default one fills no slot either: the held default build still
    // answers for this draft, and it is not what this caller was given.
    expect(heldPreviewArtifact(document)).toBe(held);
  });

  it('compiles a build that supplies table declarations and leaves the default hold in place', () => {
    const document = pinnedDraft();
    const built = buildDocument(document);
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    const held = heldPreviewArtifact(document);
    if (held === undefined) throw new Error('the default build filed no artifact');
    const before = artifactBehaviourDerivations();

    const withTable = buildDocument(document, { datasets: [codesDeclaration()] });

    if (!withTable.ok) throw new Error(withTable.diagnostics[0]?.detail ?? 'the build was refused');
    expect(withTable).not.toBe(held.result);
    expect(artifactBehaviourDerivations() - before).toBe(1);
    expect(heldPreviewArtifact(document)).toBe(held);
  });

  it('freezes the shared compile verdict so caller mutations fail and cannot poison reuse', () => {
    const draft: AuthoringDocument = {
      schemaId: 'frozen_verdict',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_measure',
          primitive: 'decimal',
          control: 'decimal',
          labelKey: 'field.f_measure',
          required: true,
        },
        {
          fieldId: 'f_unused',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.f_unused',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_measure' }],
      messages: {
        'field.f_measure': { en: 'Measure' },
        'field.f_unused': { en: 'Unused' },
      },
      locales: ['en'],
      defaultLocale: 'en',
    };
    const built = buildDocument(draft);
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    expect(built.warnings.length).toBeGreaterThan(0);
    expect(built.declaredEvidence.gaps.length).toBeGreaterThan(0);
    expect(built.declarationOrigins.length).toBeGreaterThan(0);

    const warningCount = built.warnings.length;
    const gapCount = built.declaredEvidence.gaps.length;
    const originCount = built.declarationOrigins.length;
    const firstWarning = built.warnings[0];
    const firstGap = built.declaredEvidence.gaps[0];
    const firstOrigin = built.declarationOrigins[0];
    if (firstWarning === undefined || firstGap === undefined || firstOrigin === undefined) {
      throw new Error('the fixture did not emit warning, gap, and origin metadata');
    }

    expect(() => {
      (built as unknown as { ok: boolean }).ok = false;
    }).toThrow(TypeError);
    expect(() => {
      (built.warnings as unknown as unknown[]).push({ code: 'UNUSED_FIELD' });
    }).toThrow(TypeError);
    expect(() => {
      (firstWarning as unknown as { detail: string }).detail = 'mutated';
    }).toThrow(TypeError);
    expect(() => {
      (firstWarning.suggestions as unknown as string[]).push('mutated');
    }).toThrow(TypeError);
    expect(() => {
      (built.declaredEvidence as unknown as { gaps: unknown[] }).gaps = [];
    }).toThrow(TypeError);
    expect(() => {
      (built.declaredEvidence.gaps as unknown as unknown[]).pop();
    }).toThrow(TypeError);
    expect(() => {
      (firstGap as unknown as { detail: string }).detail = 'mutated';
    }).toThrow(TypeError);
    expect(() => {
      (built.declarationOrigins as unknown as unknown[]).pop();
    }).toThrow(TypeError);
    expect(() => {
      (firstOrigin as unknown as { fieldId: string }).fieldId = 'f_mutated';
    }).toThrow(TypeError);

    const rebuilt = buildDocument(draft);
    expect(rebuilt).toBe(built);
    const reviewed = reviewDocument(draft);
    expect(reviewed.build).toBe(built);
    if (!rebuilt.ok) throw new Error('the frozen verdict turned into a failure');
    expect(rebuilt.warnings).toHaveLength(warningCount);
    expect(rebuilt.declaredEvidence.gaps).toHaveLength(gapCount);
    expect(rebuilt.declarationOrigins).toHaveLength(originCount);
  });

  it('shares a preview-first compile with subsequent build and review calls', () => {
    const document = validDraft();
    const previewBefore = previewCompiles();
    const derivesBefore = artifactBehaviourDerivations();

    const preview = compilePreview(document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
    expect(previewCompiles() - previewBefore).toBe(1);
    expect(artifactBehaviourDerivations() - derivesBefore).toBe(1);

    const built = buildDocument(document);
    if (!built.ok) throw new Error(built.diagnostics[0]?.detail ?? 'the build was refused');
    const reviewed = reviewDocument(document);
    expect(reviewed.build).toBe(built);
    expect(artifactBehaviourDerivations() - derivesBefore).toBe(1);
  });

  it('shares a single recompile across preview, build, and review after undo and redo', () => {
    const store = storeWithMeasure();
    const firstDoc = commitPositiveRule(store);
    const secondEdit = store.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    if (!secondEdit.ok) throw new Error(secondEdit.refusal.detail);
    const secondDoc = secondEdit.state.document;

    store.undo();
    const undoneDoc = store.getState().document;
    expect(undoneDoc).toBe(firstDoc);
    // The one-slot hold still carries the newer edit, so the undone draft is not held yet.
    expect(heldPreviewArtifact(undoneDoc)).toBeUndefined();

    const undoPreviewBefore = previewCompiles();
    const undoDerivesBefore = artifactBehaviourDerivations();
    const undonePreview = compilePreview(undoneDoc);
    if (!undonePreview.ok) {
      throw new Error(undonePreview.diagnostics[0]?.detail ?? 'the undone preview was refused');
    }
    const undoneReview = reviewDocument(undoneDoc);
    const undoneBuild = buildDocument(undoneDoc);
    expect(undoneReview.build).toBe(undoneBuild);
    expect(previewCompiles() - undoPreviewBefore).toBe(1);
    expect(artifactBehaviourDerivations() - undoDerivesBefore).toBe(1);

    store.redo();
    const redoneDoc = store.getState().document;
    expect(redoneDoc).toBe(secondDoc);
    expect(heldPreviewArtifact(redoneDoc)).toBeUndefined();

    const redoPreviewBefore = previewCompiles();
    const redoDerivesBefore = artifactBehaviourDerivations();
    const redonePreview = compilePreview(redoneDoc);
    if (!redonePreview.ok) {
      throw new Error(redonePreview.diagnostics[0]?.detail ?? 'the redone preview was refused');
    }
    const redoneReview = reviewDocument(redoneDoc);
    const redoneBuild = buildDocument(redoneDoc);
    expect(redoneReview.build).toBe(redoneBuild);
    expect(previewCompiles() - redoPreviewBefore).toBe(1);
    expect(artifactBehaviourDerivations() - redoDerivesBefore).toBe(1);
  });
});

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
